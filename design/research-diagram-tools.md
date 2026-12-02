# 科研示意图：多拐箭头与相对位置

从仓库根目录运行 `npm run dev:web`。工具栏的 **Path** 可逐点绘制折线；**Free Anchor** 可放置一个有名字的吸附点。选择模式下会显示圆点，点选后显示名字与坐标；这些标记只出现在编辑界面。矩阵工具的 **Style** 提供对角、上三角、列渐变、单位矩阵和行向量等样式。

使用 **Path** 逐点指定拐点；要精确保持水平和竖直，可按下方提示词让 AI 生成 `--`、`-|` 或 `|-` 路径。现有 TikZ 箭头继续正常渲染。

手写路径时，可以显式列出每个控制点。下面最后一段使用 `--`，从右侧水平进入矩阵的东侧；需要完整 LaTeX 导出时，加 `\usetikzlibrary{calc}`。

```tex
\coordinate (approach) at ($(Q.east)+(12pt,0pt)$);
\draw[->] (anchor1) -- (3,2) -| (approach) -- (Q.east);
```

## 相对位置 API

GUI：右键父节点 → **Add / Bind Child Node…**。在右侧创建新节点或选择已有子节点；选择已有子节点时，画布会高亮该节点。选择父节点的锚点，再输入 X/Y 偏移（pt），点击 **Add child** 或 **Bind child**。已有子节点须在源码里位于父节点之后。原有 **Position Relative To…** 仍可自动计算偏移。

用现有的 `applyEditAction` / `addElement`，在 `node`、`coordinate`、`matrix` 或 `image` 的模板上定义 `relativeTo`。父对象要先声明，并在子对象所在画布中有可见名称。`dxPt`、`dyPt` 为当前 TikZ 坐标系的 TeX pt；正 y 朝上；`anchor` 默认为 `center`。相对位置覆盖 `at` 的绝对坐标。节点可包含 LaTeX，命名子对象也可以继续作为下一层的父对象。

```ts
import { applyEditAction } from "@tikz-editor/core/edit/actions";
import { pt, worldPoint } from "@tikz-editor/core/coords/index";

const result = applyEditAction(source, [], {
  kind: "addElement",
  at: worldPoint(pt(0), pt(0)),
  template: {
    kind: "node",
    name: "q-label",
    text: "$Q$",
    relativeTo: { nodeName: "matrix-q", anchor: "east", dxPt: 12, dyPt: -5 }
  }
});
// A successful result returns newSource containing the attachment.
```

生成普通的 TikZ，关系随源文件保存。用 TeX 编译时在前导区加入 `\usetikzlibrary{calc}`；带矩阵时用 `\usetikzlibrary{calc,matrix}`。

```tex
\node[draw] (matrix-q) at (0,0) {Matrix};
\node (q-label) at ($(matrix-q.east)+(12pt,-5pt)$) {$Q$};
\coordinate (q-port) at ($(q-label.east)+(6pt,0pt)$);
```

编程生成矩阵图：`npx tsx tools/generate-qr-matrix-example.ts > qr-matrices.tex`。

本地画布 CLI/MCP 的启动、配对及客户端配置见 [工具文档](../tools/tikz-bridge/README.md)。
