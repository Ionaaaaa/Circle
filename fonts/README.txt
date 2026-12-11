Circle 所有專案共用的字型（2026-12-11 整理）。

原本 15 個專案各自有一份 fonts/ 資料夾，內容完全相同（3 個字型約 54MB），
15 份加起來約 820MB，GitHub Pages 部署時上傳超過 10 分鐘而失敗(Timeout)。
現在只留這一份，各專案的 editor.html 用 ../fonts/ 引用。

  ShopeeNotoSans(content)-Bold.ttf     → 700
  ShopeeNotoSans(content)-Medium.ttf   → 500
  ShopeeNotoSans(content)-Regular.ttf  → 400

新增專案時不用再複製字型，@font-face 路徑寫 ../fonts/ 即可。
檔名要一字不差（大小寫、括號），不然瀏覽器會退回系統字型。
