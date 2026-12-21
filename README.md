# Nocturne Atelier · 夜祷画室

一个为你自己用的练画档案馆：**画廊 + 练习打卡 + 参考图收藏**，哥特西幻风，纯静态，数据存在你的 GitHub 仓库里。

## 页面

| 页 | 作用 |
| --- | --- |
| 画廊 | 完成的画作，拱形画框墙，点开看大图；「拾起旧日之画」随机回看 |
| 练习 | 连续天数 / 时长 / 热力图 / 徽记 / 练习时间轴 |
| 参考 | 收藏参考图 + 标签筛选；顶部搜索条一键跳 Pixiv、Danbooru、X、Pinterest、花瓣、ArtStation、Google 图片 |
| 圣器室 | 填 GitHub Token 开启自动同步；导出/导入备份 |

## 部署到 GitHub Pages（手机也能操作）

1. 在 GitHub 新建一个公开仓库，例如 `nocturne-atelier`。
2. 把本目录全部文件上传到仓库根目录（`index.html`、`assets/`、`data/`、`.nojekyll`、`README.md`）。
3. 仓库 → Settings → Pages → Source 选 `Deploy from a branch` → 分支 `main` → 目录 `/ (root)` → Save。
4. 等一两分钟，访问 `https://<用户名>.github.io/nocturne-atelier/`。

## 开启自动同步（填 Token）

1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token。
2. Repository access 选 **Only select repositories**，只勾这个仓库。
3. Permissions → Repository permissions → **Contents: Read and write**（其余保持 No access）。
4. 生成后复制 token，在网站「圣器室」填入：所有者、仓库名、分支（默认 main）、token → **缔结契约**。
5. 以后上传作品会自动 commit 到仓库；换设备后打开网站、重新填一次 token，点「立即取回远端」即可取回全部记录。

> Token 只保存在当前浏览器的 IndexedDB 里，不会写进仓库。换设备/清浏览器数据后重新填一次即可。
> 图片上传前会在浏览器里压缩（长边 1600px JPEG），节省仓库体积。

## 数据结构

```
data/gallery.json     画廊作品元数据
data/practice.json    练习记录元数据
data/reference.json   参考图元数据
images/gallery/...    作品图（原图压缩版 + _t 缩略图）
images/practice/...
images/reference/...
```

备份：圣器室 → 导出备份，得到 `nocturne-atelier-YYYY-MM-DD.json`；换设备可导入。
