> 原文链接：[Qt 的对象树：设了 parent，就不要再 delete 它 - 码日新 · 每日文章](https://daily.xplanc.org/zh/qt/Qt-的对象树：设了-parent，就不要再-delete-它.md)

---

# Qt 的对象树：设了 parent，就不要再 delete 它

先看一段能稳定崩溃的代码：

```cpp
#include <QCoreApplication>
#include <QObject>

int main(int argc, char *argv[])
{
    QCoreApplication app(argc, argv);

    QObject *parent = new QObject;
    QObject child;                 // 栈对象
    child.setParent(parent);       // 把栈对象挂进对象树
    delete parent;                 // ~QObject 会 delete 这个栈对象
    return 0;
}
```

用 `g++ main.cpp $(pkg-config --cflags --libs Qt6Core) -fPIC -o demo && ./demo` 编译运行，通常会在 `delete parent` 处崩溃，报 `free(): invalid pointer` 或类似错误。原因不是 Qt 有 bug，而是 `parent` 和栈同时认为自己拥有 `child`。

Qt 里 parent 的含义比“父窗口”宽得多：它是所有权。理解这一点，大部分 QObject 生命周期问题都能提前避开。

## parent 做了什么

QObject 的构造函数有一个 `parent` 参数。传入非空 parent 后，这个对象会出现在 `parent->children()` 里。之后：

- parent 析构时，`~QObject()` 会遍历 children，把每个子对象 delete 掉。
- 子对象析构时，会主动从 parent 的 children 列表里移除自己。
- 因此“子对象先销毁、parent 后销毁”是安全的；“parent 先销毁、子对象还由别人管理”就会出问题。
- 信号槽连接在对象销毁时自动断开，`QPointer` 会自动变成空指针。
- 父子对象必须在同一个线程。跨线程 `setParent()` 会打印警告并拒绝；带 parent 的对象调用 `moveToThread()` 也会失败。

注意最后一条：`QObject` 的线程亲和性由它所在线程决定，父子关系要求两边线程一致。如果要在工作线程里创建对象，就不要先把 parent 指向主线程的对象。

## 哪些写法最容易出事

| 写法 | 谁负责 delete | 结果 |
| --- | --- | --- |
| `new Child(parent)` | parent | 正确，不要手动 delete，也不要再交给智能指针 |
| `new Child`（无 parent） | 自己 | 用 `unique_ptr` 或手动 delete |
| 栈对象 `Child child; child.setParent(parent);` | 编译器和 parent 都想管 | parent 先析构时崩溃 |
| `auto p = std::make_unique<Child>(parent);` | parent 和 `unique_ptr` 都想管 | 双重释放 |
| 有 parent 的对象 `moveToThread()` | 不适用 | 移动失败，对象仍留在原线程 |

栈对象这一行尤其隐蔽。下面两种写法看起来只差声明顺序，结果却完全不同：

```cpp
// 安全：child 先析构，会把自己从 parent 的列表里摘掉
QObject parent;
QObject child;
child.setParent(&parent);
```

```cpp
// 危险：parent 先析构，会 delete 栈上的 child
QObject *parent = new QObject;
QObject child;
child.setParent(parent);
delete parent;
```

第一种写法之所以没崩，是因为 C++ 按声明逆序析构局部变量；`child` 先走，`parent` 后走。它依赖的是栈的析构顺序，而不是 Qt 的保证，所以不建议作为常规写法。更清晰的做法是：栈对象不要设置 parent。

对于 `QWidget` 还要多一层：parent 不只是所有权，也是界面上的父控件。把按钮加进布局（`layout->addWidget(button)`）时，按钮会被重新挂到布局所在的父控件上；此后它的生命周期就归父控件管了。如果你同时还用 `unique_ptr` 持有这个按钮，窗口关闭时就会看到双重释放。

## 正确管理生命周期的三种方式

第一种，明确交给对象树：

```cpp
class MainWindow : public QMainWindow {
    Q_OBJECT
public:
    explicit MainWindow(QWidget *parent = nullptr)
        : QMainWindow(parent)
    {
        auto *button = new QPushButton("开始", this);
        auto *timer = new QTimer(this);
        connect(timer, &QTimer::timeout, this, &MainWindow::onTick);
        timer->start(1000);
        button->show();
    }

private slots:
    void onTick() { /* ... */ }
};
```

`button` 和 `timer` 都不需要 delete，也不应该放进 `unique_ptr`。`MainWindow` 析构时，`~QObject()` 会依次清理它们。

第二种，没有 parent 的对象交给智能指针：

```cpp
void runOnce()
{
    auto worker = std::make_unique<Downloader>(); // 没有 parent
    worker->start();
    // 函数结束时 worker 析构；如果任务异步，需要保证它活到回调完成
}
```

第三种，确实需要转移所有权时，先断开父子关系：

```cpp
std::unique_ptr<Downloader> takeOwnership(Downloader *worker)
{
    worker->setParent(nullptr); // 先从对象树摘下来
    return std::unique_ptr<Downloader>(worker);
}
```

对 `QWidget` 来说，`setParent(nullptr)` 还会让控件变成顶层窗口并隐藏，需要的话再调用 `show()`。另外，`QObject` 没有拷贝构造，不能通过值传递“复制”一个对象；想要共享访问，应该共享指针或引用，而不是复制对象。

## 排查时看什么

遇到 `~QObject()` 里的崩溃，或者 `delete` 时的 `free(): invalid pointer`，可以按下面的顺序查：

1. 搜索所有 `new Xxx(parent)`，确认它们没有被 `delete`、没有被 `unique_ptr`/`shared_ptr` 管理。
2. 搜索所有栈上的 `QObject` 派生对象，确认没有把更长寿的对象设成 parent。
3. 检查 `moveToThread()` 的对象是否带 parent；带 parent 的对象不能迁移线程。
4. 用 `QPointer<T>` 跟踪可能被对象树删掉的对象，析构后它会是 `nullptr`。
5. 调试时调用 `parent->dumpObjectTree()`，可以直接看到当前挂载的父子关系。

一句话总结：`parent` 是“我负责删你”的承诺，不是“我引用你”的备注。设了 parent 的对象，生命周期就交给对象树，代码里其他任何 delete 或智能指针都不应该再碰它。

## 相关文章

- [Qt 隐式共享：一次赋值，内存到底拷没拷](https://daily.xplanc.org/zh/qt/Qt-隐式共享：一次赋值，内存到底拷没拷.md)
- [QSettings 写了，重启怎么又没了](https://daily.xplanc.org/zh/qt/QSettings-写了，重启怎么又没了.md)
- [Qt 模型视图：数据改了，界面为什么没跟上](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)
- [Qt 链接报 vtable 未定义，问题常常不在你的代码里](https://daily.xplanc.org/zh/qt/Qt-链接报-vtable-未定义，问题常常不在你的代码里.md)
- [窗口关了，槽还在跑：Qt 连接 lambda 时少传的那个对象](https://daily.xplanc.org/zh/qt/窗口关了，槽还在跑：Qt-连接-lambda-时少传的那个对象.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
