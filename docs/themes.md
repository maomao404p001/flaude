# Themes, wallpapers and the bar: adding your own

Everything of your own lives in Flaude's data folder (`~/.flaude`, or wherever `FLAUDE_DATA_DIR`
points). Nothing here needs a restart, and nothing is fetched from the network by Flaude itself.

```
~/.flaude/
  themes/<name>/colors.toml        a theme of your own
  themes/<name>/backgrounds/       its pictures (png, jpg, gif, webp)
  backgrounds/<theme>/             pictures you added to any theme, built-in ones included
  bar.json                         which items the top bar has, and where
  bar/<name>.js                    a bar item of your own
```

With an empty data folder you get the twelve themes Flaude comes with (they are folders in the same
form, in the repo's `themes/`), each with the wallpaper it draws, and the usual bar.

## A theme is a folder

The folder's name is the theme's name: small letters, digits and `-`. Open the theme menu (Alt+T) and
it is in the list. Quickest start: in the menu, choose `複製「…」成自己的配色來改` (copy this theme);
it makes `themes/<name>-mine/` for you to edit.

`colors.toml`, complete:

```toml
mode = "dark"               # or "light"; left out, a pale background is light

# Required. These three are Omarchy's own names.
background = "#1a1b26"      # a tile
foreground = "#c0caf5"      # words
accent = "#7aa2f7"          # bold, the focus, the prompt

# Optional, also Omarchy's names.
red = "#f7768e"
yellow = "#e0af68"
green = "#9ece6a"

# Optional, Flaude's own. Each is worked out from the colours above when left out.
desk = "#13141c"            # behind the tiles
soft = "#24283b"            # code, the chosen row
line = "#2f3449"            # frames and rules
faint = "#4a5173"           # marks
mid = "#a9b1d6"             # quieter words
dim = "#7982a9"             # labels
ask = "#bb9af7"             # a closing question
tile_saturation = 72        # 0-100: how strong each tile's own colour is
tile_lightness = 70         # 0-100

wallpaper = "skyline"       # which drawing: skyline drift sun forest peaks moon waves grid clouds dawn contour meadow scanlines
font = "plex"               # a typeface to go with it: jetbrains plex sarasa wenkai maple cascadia consolas sfmono
```

Colours are `#rrggbb` (or `#rgb`). A folder that cannot be read as a theme is left out, and the menu
says which one and why in a quiet line at the bottom; the page is never broken by it. A theme of yours
with the name of a built-in stands in its place.

### An Omarchy theme works as it is

Flaude also reads the names Omarchy's `colors.toml` uses (`dark_background`, `lighter_background`,
`muted`, `dark_foreground`, `bright_foreground`, `magenta`), so a theme folder from Omarchy can be
copied into `themes/` unchanged: its palette and its `backgrounds/` are used, and its other files
(`neovim.lua`, `vscode.json`, ...) are ignored. Omarchy themes that have no `colors.toml` (older ones
keep their colours in `alacritty.toml`) need those few lines written by hand.

## Wallpapers

Every theme has the wallpaper the page draws for it, made of the theme's own colours; pictures are
extra. Alt+P steps to the next wallpaper of the theme that is on, Alt+Shift+P goes back to the drawn
one; in the theme menu, left and right do the same while you look.

To add a picture: paste it (Ctrl+V) or drop it onto an empty workspace, or use the last row of the
theme menu, or copy the file into `backgrounds/<theme>/` yourself. Pictures are kept per theme, as in
Omarchy. A pasted picture may be up to 10 MB. To remove one, delete its file.

## The bar is made of items

`bar.json` lists the items in three groups. This is the bar as it comes:

```json
{ "left": ["workspaces"], "center": ["clock", "day"], "right": ["limits", "inbox", "models", "theme"] }
```

Reorder them, move them between groups, or leave one out. The seven built-in items are `workspaces`,
`clock`, `day` (hours at work today and results done, as `3h12 · 2/5`; a click opens the day's sheet), `limits` (how much of the subscription's 5-hour and weekly limits is used, as Claude Code last reported; shown once a turn has run), `inbox` (how many answers are unread and how many conversations are at work; a click opens the list), `models` (the other models' state) and `theme` (the theme's name). Any other name is an item
of your own: a script `bar/<name>.js` that says where its text comes from.

A complete item, `bar/open.js`, showing how many conversations there are:

```js
FlaudeBar.item({
  name: 'open',                                   // the same as the file's name
  text: async () => {                             // where the text comes from; plain text, shown as it is
    const state = await (await fetch('/api/state')).json();
    return `${Object.keys(state.convs).length} open`;
  },
  every: 30,                                      // optional: ask again every 30 seconds
  click: () => window.open('/', '_blank'),        // optional: what a click does
});
```

Then add `"open"` to a group in `bar.json` and reload the page. The script is served from your data
folder only and runs in the page like Flaude's own code, so put there only what you wrote or have
read. An item that fails to load, throws, or returns no text is taken off the bar; the others stay.
A `bar.json` that cannot be read gives the bar as it comes.
