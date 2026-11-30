> 原文链接：[Qt 模型视图：数据改了，界面为什么没跟上 - 码日新 · 每日文章](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)

---

# Qt 模型视图：数据改了，界面为什么没跟上

在 Qt 的 Model/View 架构里，模型是数据的唯一入口，视图只认模型发出的信号。直接修改内部容器而不通知、插入行时忘了成对调用 begin/end、dataChanged 的角色写错，都会让界面停在旧状态。理解这套通知协议，比记住 API 更重要。

## 视图不会主动去读你的数据

很多人的第一反应是：我明明把 `QStringList` 里的值改了，视图为什么不显示新的？原因是视图不会轮询模型。它在收到信号后，才会回到模型里调用 `rowCount()` 和 `data()` 重新取数据。你改了内部的 `m_items`，视图根本不知道这件事。

下面是一个典型的错误写法：

```cpp
class StringModel : public QAbstractListModel {
public:
    // ... rowCount() 和 data() 的实现

    void setName(int row, const QString &name) {
        m_items[row] = name;   // 只改了内部数据
    }                          // 没有任何信号发出

private:
    QStringList m_items;
};
```

调用 `setName()` 后，界面上的旧文本会一直留着，直到别的操作触发视图重绘。即使重绘了，视图也可能因为缓存的索引没失效而继续显示旧值。

## 改一行：dataChanged 不能省

单行数据变化要发出 `dataChanged()`，并给出变化的范围和角色：

```cpp
void setName(int row, const QString &name) {
    if (row < 0 || row >= m_items.size()) return;
    m_items[row] = name;
    emit dataChanged(index(row), index(row), {Qt::DisplayRole, Qt::EditRole});
}
```

这里有两个细节容易踩坑：

- **范围要成对**：`topLeft` 和 `bottomRight` 都是闭区间。只改一行就传同一个 `index(row)`；改连续多行要把首尾都带上。
- **角色要匹配**：如果你只传了 `{Qt::EditRole}`，而视图显示用的是 `Qt::DisplayRole`，显示部分可能不刷新。省略角色参数（传空列表）表示“所有角色都变了”，最省事但也最粗暴。

`setData()` 是同一个道理。Qt 的编辑代理调用 `setData()` 写入新值后，模型必须自己发出 `dataChanged()`，否则界面不会更新：

```cpp
bool setData(const QModelIndex &idx, const QVariant &value,
             int role = Qt::EditRole) override {
    if (!idx.isValid() || role != Qt::EditRole) return false;
    m_items[idx.row()] = value.toString();
    emit dataChanged(idx, idx, {Qt::DisplayRole, Qt::EditRole});
    return true;
}
```

别忘了同时重写 `flags()` 把 `Qt::ItemIsEditable` 加上，否则视图根本不会让你编辑：

```cpp
Qt::ItemFlags flags(const QModelIndex &idx) const override {
    if (!idx.isValid()) return Qt::NoItemFlags;
    return QAbstractListModel::flags(idx) | Qt::ItemIsEditable;
}
```

## 插入和删除：begin 与 end 必须配对

增删行列时，模型要在修改数据前后包上一层通知：

```cpp
void append(const QString &text) {
    beginInsertRows({}, m_items.size(), m_items.size());
    m_items.append(text);
    endInsertRows();
}

void removeAt(int row) {
    if (row < 0 || row >= m_items.size()) return;
    beginRemoveRows({}, row, row);
    m_items.removeAt(row);
    endRemoveRows();
}
```

`beginInsertRows(parent, first, last)` 的 `first` 和 `last` 是新行插入后的索引，闭区间。插入一行时两者相等；一次插三行到第 2、3、4 位，就传 `(2, 4)`。

关键约束是：**在 begin 和 end 之间，模型处于“中间态”，不要调用其他模型方法，也不要 emit 别的信号**。视图在这段区间里可能已经来查询行数，如果你的数据还没改完，就会拿到不一致的结果。

## 整体重置：别一颗颗挪棋子

如果数据被整体替换，或者排序后顺序全变了，一行行发 `dataChanged()` 既麻烦又容易漏。用 reset 让视图丢弃所有缓存：

```cpp
void replaceAll(const QStringList &items) {
    beginResetModel();
    m_items = items;
    endResetModel();
}
```

`beginResetModel()` 之后，之前拿到的 `QModelIndex` 全部失效，视图会重新拉取整棵数据。代价是滚动位置、选中状态通常都会丢，所以只在真正的大变动时用。

## 树模型的 parent 不能乱答

在 `QAbstractListModel` 里，`rowCount()` 只要这样写就够了：

```cpp
int rowCount(const QModelIndex &parent = {}) const override {
    return parent.isValid() ? 0 : m_items.size();
}
```

列表模型没有子节点，任何有效的 `parent` 都必须返回 0。如果你无视 `parent` 直接返回 `m_items.size()`，视图会以为每个节点下面还有一堆子节点，不断展开，表现就是“同一份数据重复了好几层”。

写真正的树模型（`QAbstractItemModel`）时，`rowCount(parent)` 要返回 `parent` 下的子节点数，`index(row, col, parent)` 里的 `internalPointer` 要指向对应的节点。三者必须自洽，否则视图会显示空白或崩溃。

## 一个能跑起来的完整例子

把模型类放进单独的头文件，由构建系统的 moc 处理 `Q_OBJECT`，然后这样用：

```cpp
#include <QApplication>
#include <QListView>
#include "stringmodel.h"

int main(int argc, char *argv[]) {
    QApplication app(argc, argv);

    StringModel model;
    model.replaceAll({"alpha", "beta", "gamma"});

    QListView view;
    view.setModel(&model);
    view.show();

    return app.exec();
}
```

模型类里必须保留 `Q_OBJECT`。漏掉它，自定义信号不会进入元对象系统，编译能过但运行时连接不上。

## 排查清单

| 现象 | 最可能的原因 |
| --- | --- |
| 改了数据，界面完全不变 | 只改了内部容器，没发 `dataChanged()` |
| 编辑后显示还是旧值 | `setData()` 没发信号，或角色没带 `Qt::DisplayRole` |
| 插入行后视图多出空白行 | `begin/end` 的索引范围写错 |
| 树模型不停展开、数据重复 | `rowCount(validParent)` 没返回 0 |
| 排序后界面错乱 | 用逐行通知代替了 `beginResetModel()` |
| 双击无法编辑 | `flags()` 没返回 `Qt::ItemIsEditable` |

## 小结

Model/View 的契约其实只有一句话：**模型改了自己负责说**。视图是一面被动的镜子，它不会盯着你的 `QStringList` 看。把每一次数据变动都翻译成对应的信号——单行用 `dataChanged()`，增删用 `begin/end`，整体变化用 `reset`，再配合正确的 `flags()` 和 `parent` 语义，界面自然就跟上来了。下次遇到“数据明明变了却没刷新”，先别怀疑 Qt，先看看你的模型有没有开口说话。

## 相关文章

- [Qt 信号槽：槽函数到底在哪个线程执行](https://daily.xplanc.org/zh/qt/Qt-信号槽：槽函数到底在哪个线程执行.md)
- [Qt 的 deleteLater：调用了删除，对象却还活着](https://daily.xplanc.org/zh/qt/Qt-的-deleteLater：调用了删除，对象却还活着.md)
- [Qt 链接报 vtable 未定义，问题常常不在你的代码里](https://daily.xplanc.org/zh/qt/Qt-链接报-vtable-未定义，问题常常不在你的代码里.md)
- [QSettings 写了，重启怎么又没了](https://daily.xplanc.org/zh/qt/QSettings-写了，重启怎么又没了.md)
- [Qt 隐式共享：一次赋值，内存到底拷没拷](https://daily.xplanc.org/zh/qt/Qt-隐式共享：一次赋值，内存到底拷没拷.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
