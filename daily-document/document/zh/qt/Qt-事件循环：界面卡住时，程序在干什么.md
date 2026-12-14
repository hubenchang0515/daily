> 原文链接：[Qt 事件循环：界面卡住时，程序在干什么 - 码日新 · 每日文章](https://daily.xplanc.org/zh/qt/Qt-事件循环：界面卡住时，程序在干什么.md)

---

# Qt 事件循环：界面卡住时，程序在干什么

按钮点下去，窗口标题栏很快被系统标成“未响应”，进度条停在 0%，三秒后结果才一股脑冒出来。多数人的第一反应是“界面没刷新”，于是补上一行 `processEvents()`，看起来好了，某天却又变成随机崩溃。这两件事的根源都藏在 `return app.exec();` 那一行里。

## exec() 不是启动，是一个循环

很多人把 `app.exec()` 当成“启动应用”的开关，其实它进入的是主线程的事件循环，函数本身要等到 `quit()` 被调用才会返回：

```cpp
int main(int argc, char *argv[])
{
    QApplication app(argc, argv);

    QWidget window;
    window.resize(320, 120);
    window.show();

    return app.exec();   // 在这里转圈，直到最后一个窗口关闭
}
```

这个循环每一轮做的事大致是：从平台层收事件，取出到期的定时器，投递 `postEvent` 排进来的事件，处理 socket 通知，然后逐个分发给对应的 `QObject::event()`，发完再回到循环开头。

关键结论只有一句：**只要循环在转，重绘、输入、定时器、队列连接的信号才有机会被处理；循环一停，它们一起停。** 所谓“界面假死”，死掉的从来不是窗口，而是这个循环。

## 卡住的不是界面，是那个循环

下面这段代码能稳定复现“点了就白屏”：

```cpp
#include <QApplication>
#include <QElapsedTimer>
#include <QLabel>
#include <QPushButton>
#include <QThread>
#include <QVBoxLayout>
#include <QWidget>

int main(int argc, char *argv[])
{
    QApplication app(argc, argv);

    QWidget window;
    auto *layout = new QVBoxLayout(&window);
    auto *label = new QLabel(QStringLiteral("等待点击"), &window);
    auto *button = new QPushButton(QStringLiteral("开始计算"), &window);
    layout->addWidget(label);
    layout->addWidget(button);

    QObject::connect(button, &QPushButton::clicked, label, [label] {
        QElapsedTimer timer;
        timer.start();
        QThread::sleep(3);                  // 代表一段耗时计算
        label->setText(QStringLiteral("耗时 %1 ms").arg(timer.elapsed()));
    });

    window.resize(320, 120);
    window.show();
    return app.exec();
}
```

点击后窗口三秒内完全不重绘，`label` 的新文字也要等到结束后才出现。原因不是 `setText` 慢，而是它只做了两件事：把内部数据改掉，再 `post` 一个 `QEvent::UpdateRequest`。真正的绘制发生在事件循环取到这个事件、调用 `paintEvent` 的时候，而此刻线程还卡在 `sleep` 里，根本回不到循环。

这也解释了一个常见误会：窗口管理器在几秒内收不到响应就把标题栏变成“未响应”，那是外部观察的结果，Qt 并没有做什么特殊处理。

判断标准可以很粗暴：**任何可能超过 50～100 ms 的主线程函数，都会让用户感觉到一次卡顿。** 这个量级以下可以不管，以上就该换做法。

## processEvents 的诱惑

最省事的“修复”是在循环里插 `processEvents()`：

```cpp
void TaskDialog::onStart()
{
    for (int i = 0; i < 100; ++i) {
        doSomeWork(i);
        QCoreApplication::processEvents();   // 让界面“看起来”还活着
        progressBar->setValue(i);            // 此时 this 可能已经不存在
    }
}
```

`QCoreApplication::processEvents()` 会把调用线程当前排队的事件**全部**处理一遍，其中也包括用户输入。也就是说，在你的函数还没返回的时候，用户又点了一次“开始”，或者关掉了对话框导致 `this` 被 `delete`，控制权却还会回到循环里继续访问 `this`——这是重入，不是多线程，但后果一样：崩溃。

`processEvents(QEventLoop::ExcludeUserInputEvents)` 能挡掉一部分输入事件，挡不住定时器回调里删对象、也挡不住窗口关闭触发的析构。它只是把概率降低，不会让代码变正确。

## 局部事件循环有用，但有边界

`QDialog::exec()`、`QDrag::exec()`、等待网络回复，用的都是嵌套事件循环——在外层循环里再开一个小循环：

```cpp
QEventLoop loop;
QNetworkReply *reply = manager.get(request);

QObject::connect(reply, &QNetworkReply::finished, &loop, &QEventLoop::quit);
QTimer::singleShot(5000, &loop, &QEventLoop::quit);   // 兜底，别无限等
loop.exec();

if (reply->isFinished()) {
    // 正常读取
}
reply->deleteLater();
```

这段代码期间主窗口仍在重绘，也仍然接受输入（它不是模态的）。所以要么把相关控件 `setEnabled(false)`，要么像 `QDialog::exec()` 那样把窗口设成模态——模态的本质就是“循环还在转，但输入被拦在门外”，这也是模态对话框存在时主窗口能重绘却不响应点击的原因。

局部循环的风险同样来自重入：只要循环在跑，任何对象的槽都可能被调用。等待期间要假定“世界会变”，不要持有裸指针穿过 `exec()`。

## 把长任务挪出去

三条路，按复杂度排：

**一、工作线程 + 队列信号。** 最通用，注意 worker 不能有 parent，否则 `moveToThread` 会失败：

```cpp
class Worker : public QObject
{
    Q_OBJECT
public slots:
    void run()
    {
        for (int i = 0; i < 100; ++i) {
            QThread::msleep(30);
            emit progress(i);          // 跨线程自动走 QueuedConnection
        }
        emit finished();
    }
signals:
    void progress(int percent);
    void finished();
};

// 装配
auto *thread = new QThread(this);
auto *worker = new Worker;             // 故意不给 parent
worker->moveToThread(thread);
connect(thread, &QThread::started, worker, &Worker::run);
connect(worker, &Worker::progress, progressBar, &QProgressBar::setValue);
connect(worker, &Worker::finished, thread, &QThread::quit);
connect(thread, &QThread::finished, worker, &QObject::deleteLater);
connect(thread, &QThread::finished, thread, &QObject::deleteLater);
thread->start();
```

**二、`QtConcurrent::run` + `QFutureWatcher`。** 一次性任务，不想自己管线程生命周期时最省事。

**三、切片回主线程。** 任务本身不能挪线程（比如必须操作 GUI 对象）时，把它拆成小步，每步结束时让出控制权：

```cpp
void Widget::step(int i)
{
    if (i >= 100) {
        return;
    }
    doSomeWork(i);
    progressBar->setValue(i);

    // 0 毫秒不是“立刻执行”，而是排到事件队列尾部，
    // 当前栈先返回，循环转一圈再取出来
    QTimer::singleShot(0, this, [this, i] { step(i + 1); });
}
```

`singleShot(0)` 和 `QMetaObject::invokeMethod(obj, "...", Qt::QueuedConnection)` 是同一个思路：不是加速，而是**拆开**，让中间那次重绘和输入有机会插进来。

## 几个容易忽略的点

| 现象 | 真正的原因 |
| --- | --- |
| 进度条不动 | `setValue` 只改内部值并发更新请求，绘制等循环 |
| `QTimer` 不触发 | 事件循环没转，定时器再精确也没用 |
| 信号发了槽没调 | 跨线程 `QueuedConnection` 依赖**接收者**所在线程的循环 |
| 关窗口时卡住 | `closeEvent` 或析构里做了耗时操作，同样占着主线程 |
| 窗口白屏但 CPU 不高 | 线程在等锁或 IO，循环照样停着 |

还有两个细节值得记住：

- `update()` 是请求，多次调用会被合并成一次 `paintEvent`；`repaint()` 是同步的，会立刻画。在循环里反复 `repaint()` 比卡死更糟，它把卡顿变成了一帧一帧的抖动。
- `QThread::sleep()` 会真正阻塞；`QTest::qWait()` 内部会跑事件循环。调试时把两者混用，看到的时序现象会完全对不上。

## 收尾

回到开头那三秒。真正的问题不是“界面没刷新”，而是主线程在该返回事件循环的时候没有返回。`processEvents()` 让它看起来返回了，代价是把一次可预期的卡顿换成了不可预期的重入崩溃。

下次再遇到白屏，先别加 `processEvents()`，问自己两个问题：这段代码能不能挪到别的线程？不能的话，能不能拆成若干步、每步都让出一次控制权？答案通常就在这两个问题里。

## 相关文章

- [Qt 链接报 vtable 未定义，问题常常不在你的代码里](https://daily.xplanc.org/zh/qt/Qt-链接报-vtable-未定义，问题常常不在你的代码里.md)
- [Qt 模型视图：数据改了，界面为什么没跟上](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)
- [窗口关了，槽还在跑：Qt 连接 lambda 时少传的那个对象](https://daily.xplanc.org/zh/qt/窗口关了，槽还在跑：Qt-连接-lambda-时少传的那个对象.md)
- [Qt 的 deleteLater：调用了删除，对象却还活着](https://daily.xplanc.org/zh/qt/Qt-的-deleteLater：调用了删除，对象却还活着.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
