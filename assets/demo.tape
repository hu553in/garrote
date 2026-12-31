Output assets/demo.gif

Set Shell "bash"
Set Width 1280
Set Height 720
Set FontSize 30
Set FontFamily "Fira Code Nerd Font Mono"
Set Padding 46
Set LetterSpacing 0
Set LineHeight 1.06
Set CursorBlink false
Set Framerate 25
Set Theme { "name":"Garrote", "background":"#0a0a0a", "foreground":"#cfcbca", "cursor":"#ff4258", "red":"#ff4258", "brightRed":"#ff4258", "brightWhite":"#ffffff" }

Hide
Type@1ms `exec docker start -ai "$GARROTE_DEMO"`
Enter
Wait+Line@10s /❯/
Type@1ms `PROMPT_COMMAND='printf "\n"'; trap 'printf "\033[0m"' DEBUG`
Enter
Ctrl+l
Sleep 120ms
Type@4ms "garrote list --ports --tree"
Enter
Wait+Screen@5s /tcp:3000 +\| node web\.js/
Wait+Screen@5s /tcp:8080 +\| node api\.js/
Wait+Screen@5s /tcp:9090 +\| └─ node worker\.js/
Wait+Line@5s /❯/
Sleep 200ms

Show
Sleep 1200ms
Type@58ms "garrote"
Sleep 100ms
Type@79ms " :3000"
Sleep 360ms
Enter
Wait+Screen@5s /killed pid .* \[tcp:3000\]/
Wait+Line@5s /❯/
Sleep 1000ms

Type@48ms "garrote "
Type@66ms "--tree"
Sleep 120ms
Type@77ms " :8080"
Sleep 360ms
Enter
Wait+Screen@6s /killed pid .* \[tcp:8080\]/
Wait+Screen@6s /killed pid .* \[tcp:9090\]/
Wait+Line@6s /❯/
Sleep 2250ms

Ctrl+l
Sleep 90ms
Type@41ms "garrote list "
Type@51ms "--ports --tree"
Sleep 340ms
Hide
Ctrl+u
Ctrl+d
Sleep 500ms
