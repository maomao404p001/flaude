# 用手機接 Flaude

人不在電腦前，也能用手機看對話、說一句話、回答 Claude 在等的問題。

**先講清楚打開它代表什麼：配對好的手機，可以讓 Claude 在這台電腦上做事。** 誰拿著那支解鎖的手機，誰就能。
預設是關的；你不打開，它就一直關著。

## 要準備的

- 一條只有你用的 https 通道，從外面通到這台電腦。下面寫兩種：Tailscale 和 Cloudflare Tunnel，選一種就好。
- 電腦上的 Flaude 是開著的。電腦睡著或關機，手機就連不到。

兩種怎麼選：

- **Tailscale**：只有登入同一個 Tailscale 帳號的裝置連得到這個網址，其他人連頁面都看不到。最簡單，先選這個。
- **Cloudflare Tunnel**：要有一個自己的網域放在 Cloudflare。網址在網路上誰都打得開，但沒配對過的裝置進不了 Flaude。

下面的例子都用 4510 這個埠，你可以換成別的沒在用的數字；通道和 `remote.json` 要寫同一個。

## 打開它：用 Tailscale

1. 電腦和手機都裝 Tailscale，用同一個帳號登入。
2. 在電腦上開一個終端機，打：

   ```
   tailscale serve --bg 4510
   ```

   它會印出一個網址，長得像 `https://desk.your-tailnet.ts.net`。如果它說這個帳號還沒開 HTTPS，照它給的連結去後台打開，再打一次。
3. 打開 Flaude 的資料夾（`~/.flaude`，Windows 是 `C:\Users\你的名字\.flaude`），新增一個檔案 `remote.json`，內容寫：

   ```
   { "origin": "https://desk.your-tailnet.ts.net", "port": 4510 }
   ```

   `origin` 換成上一步印出來的網址，只寫到網址的名字，後面不要加斜線或路徑。
4. 把 Flaude 關掉再開。開起來時會說 `手機：https://…`，就是打開了。

## 打開它：用 Cloudflare Tunnel

1. 電腦裝 `cloudflared`，然後一次做完這幾步（`flaude` 是通道的名字，`flaude.example.com` 換成你網域底下的一個名字）：

   ```
   cloudflared tunnel login
   cloudflared tunnel create flaude
   cloudflared tunnel route dns flaude flaude.example.com
   ```

2. 讓通道跑起來，指到 4510：

   ```
   cloudflared tunnel run --url http://127.0.0.1:4510 flaude
   ```

   這個視窗要一直開著；關掉就連不到了。
3. 在 Flaude 的資料夾新增 `remote.json`：

   ```
   { "origin": "https://flaude.example.com", "port": 4510 }
   ```

4. 把 Flaude 關掉再開，看到 `手機：https://…` 就是打開了。

不要用 `cloudflared tunnel --url …` 這種快速通道：它的網址每次都不一樣，每換一次就要重新配對。

## 先確認通道把名字傳對了

Tailscale Serve 試過了（2026-12-21，Windows）：名字原封不動傳過來。Cloudflare Tunnel 還沒試過。Flaude 只回應打到 `remote.json` 裡那個名字的請求；如果通道在半路把名字換掉，手機會被擋。

Flaude 開著的時候，在任何一台連得到那個網址的電腦上打：

```
curl -s https://desk.your-tailnet.ts.net/api/state
```

- 回 `這支手機還沒配對`：名字傳對了，可以去配對。
- 回 `這個位址跟設定的不一樣：A / B`：通道把名字換成了 A，Flaude 等的是 B。手機上也會看到同一句話。

## 配對

1. 在電腦的 Flaude 按 **Alt+Shift+M**，再按 Enter，畫面上出現一個 QR 碼。
2. 兩分鐘內用手機的相機掃它，打開那個網址。一個碼只能用一次；過期了就再按一次 Alt+Shift+M。
3. 幫這支手機取個名字，按 **配對**。

配好之後，手機打開那個網址就直接是 Flaude；登入會記住 400 天。
最多配 20 支。一分鐘內同一個地方試太多次，會叫你等幾分鐘再掃。

想放在主畫面像 App 一樣：iPhone 在 Safari 按分享，選「加入主畫面」；Android 在瀏覽器選單選「安裝應用程式」。

## 手機上能做什麼

- 看清單和每一段對話。在等你回的排在最上面。
- 在已經開著的對話裡說一句話（電腦上那格會在這句上面標一個淡淡的「從手機」）。沒送出去的會留著，按「重送」再送一次，不會變成兩句。
- 聊完按「帶去做事」，帶到那個專案開工。
- 在你的專案裡開一個做事的對話。
- 回答 Claude 正在問的那一題：只能「允許」或「不允許」這一次，沒有「以後都允許」。
- 停下正在跑的那一輪。
- 用說的：輸入框空著時按右邊的麥克風，說完按「完成」，字會放進輸入框，看過再送。電腦上要有 Superwhisper；它設成 Cloud 時，錄音會送到 Superwhisper 的伺服器去轉，設成 Offline 就只在你電腦上轉。Flaude 不留錄音，轉出來的字會留在 Superwhisper 的紀錄裡。
- 看檔案。
- 換配色：清單右上角的圓點，跟電腦的 Alt+T 同一張選單。點一個就先看，按「就用這個」才算數。也能複製配色、放自己的圖當桌布，這兩樣存在電腦裡，最多一張 10 MB。
- 打開通知：在「更多」按「打開通知」。有對話在等你回答、或做完了，手機會跳通知；點它就打開那段對話。iPhone 要從主畫面的圖示打開才收得到，Safari 分頁裡收不到。

通知經過手機自己的推播服務（Apple 或 Google），送過去的只是一下「敲門」，裡面沒有任何對話的字。手機被敲醒之後，才透過你的通道回來問這台 Flaude 發生了什麼。

## 手機上不能做什麼

- 不能跑 `!` 開頭的指令。
- 不能存檔、不能開新資料夾。
- 不能改一格的權限模式。
- 看不到裝在桌面上的網站和密碼（`{secret:…}` 那些）。
- 不能改設定、不能更新 Flaude。
- 不能接手終端機裡的 Claude。
- Flaude 自己的密碼檔，在電腦和手機上都不會顯示。

## 把一支手機登出

只要還有手機配對著，電腦 Flaude 上方那條就會有一個小小的手機輪廓。

1. 在電腦按 **Alt+Shift+M**：列出每一支手機，最後一次用是什麼時候、從哪裡連的。
2. 選那一支，按 **X** 登出它；按 **Shift+X** 全部登出。

登出的那一刻，手機上開著的東西就斷了，它的通知也一起停。手機掉了，第一件事就是做這個。

要整個關掉手機這條路：刪掉 `remote.json`，把 Flaude 關掉再開。沒有這個檔，就沒有第二個埠在聽。

## 還沒在真的手機上試過的

到目前為止，手機這一塊都是在電腦上的模擬瀏覽器裡測的（iPhone 和 Android 的螢幕大小、亮暗兩種配色）。下面這些都還沒有人在真的手機上做過：

- 用真的相機掃 QR 碼配對。
- iPhone 的 Safari、Android 的 Chrome，實際打開這一頁。
- 加到主畫面之後，從圖示打開。
- 通知：iPhone（從主畫面打開的）和 Android 真的收到、點了會不會打開那段對話。
- Cloudflare Tunnel 有沒有把網址的名字原封不動傳給 Flaude（上面那條 `curl` 就是在查這個；Tailscale Serve 傳得對）。
- 打字時手機鍵盤會不會蓋住輸入框。
- 往右滑回上一頁、長按一段字跳出的卡片，用手指實際操作。
- 在電腦上登出之後，手機上開著的那一頁是不是馬上斷。
- 400 天的登入，iPhone 會不會提早把它清掉。
