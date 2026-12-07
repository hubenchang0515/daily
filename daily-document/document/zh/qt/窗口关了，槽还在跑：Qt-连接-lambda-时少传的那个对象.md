> 原文链接：[窗口关了，槽还在跑：Qt 连接 lambda 时少传的那个对象 - 码日新 · 每日文章](https://daily.xplanc.org/zh/qt/窗口关了，槽还在跑：Qt-连接-lambda-时少传的那个对象.md)

---

# 窗口关了，槽还在跑：Qt 连接 lambda 时少传的那个对象

Qt 里用 lambda 连接信号很顺手，但有一种崩溃特别隐蔽：窗口已经关了，某个异步回调才姗姗来迟，lambda 仍然被调用，于是它访问了早已销毁的成员对象。调试时现场往往已经乱了，看起来像随机内存错误。问题通常不在业务逻辑，而在 `connect` 少传了一个参数。

## 一个能稳定复现的例子

下面这个小窗口里，点击按钮后启动一个单次定时器，2 秒后回调里读取成员变量 `count_`：

```cpp
#include <QApplication>
#include <QDebug>
#include <QPushButton>
#include <QTimer>
#include <QVBoxLayout>
#include <QWidget>

class Panel : public QWidget {
public:
    explicit Panel(QWidget *parent = nullptr) : QWidget(parent) {
        auto *button = new QPushButton("2 秒后打印", this);
        auto *layout = new QVBoxLayout(this);
        layout->addWidget(button);
        resize(240, 80);

        connect(button, &QPushButton::clicked, this, [this]() {
            auto *timer = new QTimer; // 没有 parent，模拟独立存活的发送者
            timer->setSingleShot(true);
            timer->setInterval(2000);

            // 缺少 context 对象
            connect(timer, &QTimer::timeout, [this, timer]() {
                qDebug() << "count =" << count_;
                timer->deleteLater();
            });

            timer->start();
        });
    }

private:
    int count_ = 42;
};

int main(int argc, char *argv[]) {
    QApplication app(argc, argv);
    Panel panel;
    panel.show();
    return app.exec();
}
```

操作步骤很简单：点击按钮，立刻关闭窗口，等待 2 秒。`Panel` 已经析构，但 `timer` 还活着；超时后信号发出，lambda 照样执行，`this->count_` 就成了悬空访问。它可能打印乱码，也可能直接崩溃。

## 为什么连接不会自动断开

Qt 的信号槽连接，本质上需要知道“接收者什么时候死了”。当你把成员函数作为槽时，接收者是一个 `QObject`，Qt 会在接收者销毁时自动断开连接：

```cpp
connect(sender, &Sender::done, receiver, &Receiver::handleDone);
```

但 lambda 只是一个可调用对象，不是 `QObject`。如果你写成下面这种三参数形式：

```cpp
connect(sender, &Sender::done, []() { /* ... */ });
```

Qt 只知道发送者是谁，不知道这个 lambda 逻辑上属于哪个对象。连接的生命周期只能跟着发送者走：发送者销毁，连接断开；发送者还活着，lambda 就还能被调用。

| 写法 | 绑定对象 | 接收方销毁后 |
| --- | --- | --- |
| `connect(sender, &S::sig, []{})` | 只有 sender | 仍可能执行 |
| `connect(sender, &S::sig, receiver, &R::slot)` | sender + receiver | 自动断开 |
| `connect(sender, &S::sig, receiver, []{})` | sender + receiver | 自动断开 |
| `connect(sender, &S::sig, context, []{})` | sender + context | 自动断开 |

关键在第三列：只要 lambda 捕获了 `this` 或访问了对象成员，就应该给它绑定一个 context 对象。

## 修法：把接收者放到 lambda 前面

把上面的连接改成四参数形式：

```cpp
connect(timer, &QTimer::timeout, this, [this, timer]() {
    qDebug() << "count =" << count_;
    timer->deleteLater();
});
```

这里的 `this` 有两个角色：

- 作为 context：`Panel` 销毁时，Qt 自动断开这条连接；
- 作为捕获对象：lambda 内部可以安全地访问成员。

这样即使定时器还没触发，窗口关闭后连接也会失效，回调不会再进入。

这个问题在网络请求里更常见。`QNetworkReply` 的生命周期往往独立于界面，返回时间也不受控制：

```cpp
void SearchPanel::startSearch()
{
    auto *reply = nam_.get(QNetworkRequest(QUrl("https://api.example.com?q=qt")));

    connect(reply, &QNetworkReply::finished, this, [this, reply]() {
        if (reply->error() != QNetworkReply::NoError) {
            statusLabel_->setText(reply->errorString());
        } else {
            statusLabel_->setText(QString::fromUtf8(reply->readAll()).left(100));
        }
        reply->deleteLater();
    });
}
```

请求没回来时用户关闭页面，`this` 被销毁，连接也会随之断开，不会再去更新已经不存在的 `statusLabel_`。

## context 还会影响执行线程

context 不只是“活着才调用”的开关，它还参与线程判断。连接类型为默认的 `Qt::AutoConnection` 时：

- 发送者和 context 在同一线程，lambda 直接在当前线程执行；
- 不在同一线程，lambda 会排队到 context 所属线程的事件循环执行。

这意味着下面这种写法，既绑定了生命周期，也明确了 UI 更新应该回到 `this` 所在的线程：

```cpp
connect(worker, &Worker::progressChanged, this, [this](int value) {
    progressBar_->setValue(value);
});
```

如果省略 context，Qt 没有接收者线程可参考，跨线程场景下就容易出现“回调跑在意外线程里”的问题。凡是 lambda 会碰 UI 或对象成员，都不要省略这个参数。

## 没有合适的 QObject context 时怎么办

有些回调不属于某个界面对象，比如纯数据处理。这时可以按情况选择：

- 能绑定对象就绑定对象，这是最直接的方案。
- 发送者自己就是合适的生命周期边界时，可以把发送者当 context，例如 `connect(timer, &QTimer::timeout, timer, [timer]() { ... });`
- 确实没有 QObject 可用时，用 `QPointer` 做弱引用守卫：

```cpp
QPointer<Panel> guard(this);
connect(reply, &QNetworkReply::finished, [guard, reply]() {
    if (!guard)
        return;
    guard->handleReply(reply);
    reply->deleteLater();
});
```

`QPointer` 能避免野指针，但它不会帮你处理线程亲和性；能传 context 时，优先传 context。

## 写连接时可以养成的习惯

- lambda 里出现 `this`、成员变量、UI 控件指针时，默认写成四参数 `connect`。
- 看到三参数的 lambda 连接，先问一句：这个发送者一定比接收者先死吗？
- 接口返回的对象、单例发出的信号、跨线程 worker 的通知，都不要假设回调时机可控。
- 构建时打开 Clazy 检查，`clazy-lambda-in-connect` 能帮你抓出缺少 context 的连接。

```bash
# CMake 示例：启用 clazy（需先安装 clazy）
cmake -S . -B build -DCMAKE_CXX_COMPILER=clazy
cmake --build build
```

Qt 的对象树和 `deleteLater` 解决的是“对象何时被删除”，而 context 参数解决的是“对象没了之后回调还会不会进来”。这两个问题经常一起出现，但修法不一样。只要 lambda 连接还要碰对象状态，就把那个对象放在 lambda 前面，让 Qt 替你守住这条边界。

## 相关文章

- [Qt 的 deleteLater：调用了删除，对象却还活着](https://daily.xplanc.org/zh/qt/Qt-的-deleteLater：调用了删除，对象却还活着.md)
- [Qt 链接报 vtable 未定义，问题常常不在你的代码里](https://daily.xplanc.org/zh/qt/Qt-链接报-vtable-未定义，问题常常不在你的代码里.md)
- [Qt 信号槽：槽函数到底在哪个线程执行](https://daily.xplanc.org/zh/qt/Qt-信号槽：槽函数到底在哪个线程执行.md)
- [Qt 模型视图：数据改了，界面为什么没跟上](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)
- [QSettings 写了，重启怎么又没了](https://daily.xplanc.org/zh/qt/QSettings-写了，重启怎么又没了.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
