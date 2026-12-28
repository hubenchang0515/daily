> 原文链接：[Qt 布局：你设的尺寸为什么总被改掉 - 码日新 · 每日文章](https://daily.xplanc.org/zh/qt/Qt-布局：你设的尺寸为什么总被改掉.md)

---

# Qt 布局：你设的尺寸为什么总被改掉

很多人第一次写 Qt 界面时都遇到过类似现象：在构造函数里给输入框写了 `setGeometry(0, 0, 300, 32)`，编译运行也一切正常，但窗口一显示，输入框却横跨整个窗口；给按钮设了 100 像素宽，最后却被拉成一条长条。代码明明写对了，位置和大小却像是被别人改过。

动手改尺寸之前，先看父窗口上有没有布局管理器。只要控件被加进了布局，它的几何信息就不再归你控制。

## 布局才是尺寸的最终决定者

Qt 里的几何设置有两套逻辑。一套来自你手动调用 `setGeometry()`、`resize()`、`move()`；另一套来自 `QLayout`。布局管理器在窗口显示、窗口缩放、子控件尺寸变化、样式切换时都会重新计算每个子控件的位置和大小，然后直接调用 `setGeometry()` 把它们摆好。你之前写的那次调用，早被覆盖了。

所以判断标准很简单：

- 顶层窗口没有父布局，`resize()` 和 `move()` 归你管；
- 控件一旦被 `addWidget()`、`addLayout()` 交给布局，位置和大小就由布局决定，手动 `setGeometry()` 只能算一次临时赋值。

如果确实想让某个控件保持固定尺寸，正确做法是设置约束，例如 `setFixedSize()`、`setMinimumWidth()`、`setMaximumHeight()`，或者调整 `QSizePolicy`，而不是继续调用 `setGeometry()` 强行改大小。

## sizeHint 与 sizePolicy

布局计算尺寸时，主要参考三个东西：

- `sizeHint()`：控件的理想尺寸；
- `minimumSizeHint()`：布局最多能把它压到多小；
- `sizePolicy()`：在水平、垂直两个方向上，它愿不愿意变大或变小。

常见策略可以这样理解：

| 策略 | 含义 | 典型场景 |
| --- | --- | --- |
| `Fixed` | 保持 `sizeHint`，不伸不缩 | 按钮、图标 |
| `Minimum` | 可以变大，但不主动要空间 | 不希望被压缩的标签 |
| `Maximum` | 可以缩小，但不主动变大 | 限高的输入区域 |
| `Preferred` | 默认值，可伸可缩，优先级一般 | 大多数控件 |
| `Expanding` | 主动吃掉多余空间 | 文本框、画布 |
| `Ignored` | 忽略 `sizeHint`，尽量占满 | 特殊占位控件 |

这里容易混淆的是 `Minimum` 和 `Expanding`。两者都能变大，但只有 `Expanding` 会主动争取多余空间。如果一行里放了输入框和两个按钮，输入框通常是 `Expanding`，按钮是 `Fixed` 或 `Minimum`，于是窗口变宽时，多出来的宽度会进入输入框，按钮保持原样。

自定义控件经常遇到一个问题：继承 `QWidget` 后什么都没设置，放进布局里却缩小到几乎看不见。原因在于 `QWidget` 默认的 `sizeHint()` 是无效尺寸，布局没有可用参考，只能把它压到最小。这时要重写 `sizeHint()` 和 `minimumSizeHint()`：

```cpp
class Badge : public QWidget {
public:
    using QWidget::QWidget;

    QSize sizeHint() const override { return {120, 32}; }
    QSize minimumSizeHint() const override { return {80, 32}; }

protected:
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        p.drawText(rect(), Qt::AlignCenter, "NEW");
    }
};
```

如果控件内容会动态变化，例如文字变长、数量增加，尺寸变化后还要调用 `updateGeometry()`，布局才会重新询问 `sizeHint()` 并刷新位置。

## 拉伸因子：多余空间怎么分

`QBoxLayout::addWidget()` 的第二个参数是拉伸因子。下面的横向布局里，输入框拿 1 份，两个按钮保持自己的尺寸：

```cpp
auto *edit = new QLineEdit(&dlg);
edit->setMinimumWidth(240);

auto *ok = new QPushButton("确定", &dlg);
auto *cancel = new QPushButton("取消", &dlg);
ok->setFixedWidth(80);
cancel->setFixedWidth(80);

auto *row = new QHBoxLayout;
row->addWidget(edit, 1);   // 拉伸因子为 1
row->addWidget(ok);
row->addWidget(cancel);

auto *root = new QVBoxLayout(&dlg);
root->addLayout(row);
root->addStretch(1);       // 把这一行顶到窗口上方

dlg.resize(420, 120);
dlg.show();
```

拉伸因子的分配规则有两点需要记住：

1. 只有当所有固定尺寸和 `sizeHint` 都满足后，剩下的空间才按拉伸因子分配；
2. 拉伸因子只在其所在的布局内部起作用。横向布局里的 `stretch` 决定一行内谁变宽，管不到纵向空间；纵向的空余要靠外层布局的 `addStretch()` 或纵向拉伸因子来处理。

`addStretch()` 本质上添加了一个 `Expanding` 的弹簧项。它不需要显示任何东西，专门用来吃掉多余空间。常见用途是把控件推到一侧、把按钮组推到右下角，或者让表单靠上排列。

## 几个容易忽略的细节

**隐藏的控件默认不占位。** 调用 `hide()` 后，布局会把它当成不存在，后面的控件自动补上来。如果希望它隐藏后仍保留原来的位置，可以这样做：

```cpp
auto *policy = widget->sizePolicy();
policy.setRetainSizeWhenHidden(true);
widget->setSizePolicy(policy);
```

注意区分 `hide()` 和透明度为 0：后者只是看不见，布局仍然给它留位置。

**最小尺寸会一路传到窗口。** 如果一行里所有控件的最小宽度加起来超过窗口宽度，顶层窗口就无法继续缩小，再拖也拖不动。遇到窗口缩不小时，先检查布局里有没有 `setMinimumWidth()` 很大的控件，或者图片、文本标签没有设置合理的 `minimumSizeHint()`。

**对话框可以主动跟着内容走。** 对于内容固定的对话框，可以设置：

```cpp
dlg.layout()->setSizeConstraint(QLayout::SetFixedSize);
```

这样窗口会锁在布局算出的 `sizeHint` 上，用户不能任意拖大拖小。但它不适合内容会变化的界面，也不适合需要在窗口里滚动的场景。

**布局边距和间距也会影响外观。** `setContentsMargins(0, 0, 0, 0)` 去掉四周留白，`setSpacing(6)` 控制控件之间的缝隙。如果视觉上总觉得控件贴边或离得太远，先确认是边距问题，而不是去改控件尺寸。

## 排查顺序

再遇到“尺寸不对”，可以按下面的顺序检查：

1. 控件是否已经加入某个布局？如果是，去掉手动 `setGeometry()`；
2. 用 `sizePolicy()` 确认水平、垂直方向谁应该变大；
3. 检查 `minimumWidth`、`maximumHeight`、`setFixedSize()` 之间有没有互相打架；
4. 自定义控件是否实现了合理的 `sizeHint()` 和 `minimumSizeHint()`；
5. 动态内容变化后是否调用了 `updateGeometry()`；
6. 最后再看边距、间距和 `addStretch()` 的位置。

布局管理器看似在和你争夺控件的尺寸，但它做的其实是把“窗口变大时谁该变宽”这件事从每处硬编码里抽出来，交给一套可以嵌套、可以复用、能随字体和翻译变化的规则处理。明白每份控件尺寸来自哪里之后，`setGeometry()` 就不再是救命工具，而是只在那些确实需要脱离布局的少数场景里登场。

## 相关文章

- [Qt 事件循环：界面卡住时，程序在干什么](https://daily.xplanc.org/zh/qt/Qt-事件循环：界面卡住时，程序在干什么.md)
- [Qt 隐式共享：一次赋值，内存到底拷没拷](https://daily.xplanc.org/zh/qt/Qt-隐式共享：一次赋值，内存到底拷没拷.md)
- [Qt 模型视图：数据改了，界面为什么没跟上](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)
- [Qt 的 deleteLater：调用了删除，对象却还活着](https://daily.xplanc.org/zh/qt/Qt-的-deleteLater：调用了删除，对象却还活着.md)
- [QSettings 写了，重启怎么又没了](https://daily.xplanc.org/zh/qt/QSettings-写了，重启怎么又没了.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
