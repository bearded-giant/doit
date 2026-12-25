# doit

[![Tests](https://github.com/bearded-giant/doit/actions/workflows/run-tests.yml/badge.svg)](https://github.com/bearded-giant/doit/actions/workflows/run-tests.yml)

doit is a modular todo and notes system that lives where you already work. The same lists show up in a Neovim plugin, a tmux add-on, a `doit` command for any shell, and an MCP server so Claude Code can read and write them too. One small daemon per machine does every write, and if you want more than one machine, a server you deploy to Vercel keeps them in sync and hosts a private Discord app.

doit began as a way to track tasks and keep simple markdown notes per project. As a Principal Engineer with many disparate things to keep track of, I wanted a simple way to do that without leaving my editor. I've tried many task managers, but they all seemed too complex - I just needed to know what I needed to do, without bells and whistles.

> This project is a fork of [Dooing](https://github.com/atiladefreitas/dooing) by [atiladefreitas](https://github.com/atiladefreitas), expanded with a modular framework and additional plugins such as project notes and calendar.

## Features

- **Modular Framework** - Use only the components you need
- **Task Management** - Create, organize, and track to-dos
- **Nested To-dos** - Break a task into subtasks with `a`; a subtree stays together in nvim, tmux, and the MCP server
- **Project Notes** - Maintain project-specific documentation
- **Tags & Filtering** - Categorize tasks with #tags
- **Due Dates** - Set deadlines with calendar integration
- **Priorities** - Assign and sort by importance
- **Time Estimation** - Track estimated completion time
- **Import/Export** - Backup or share your tasks, or export pending items to markdown with `E`
- **Lualine Integration** - Show active tasks in your statusline
- **Tmux Add-on** - Optional tmux integration with shared data (see below)
- **Command Line** - A `doit` command to browse, add, and edit items from any shell (see [Command Line](#command-line))
- **MCP Server** - Claude Code and other MCP clients work the same lists you do (see [MCP Server](#mcp-server-claude-code-integration))
- **Window-Linked Lists** - Each tmux window holds its own active list; `daily` stays one popup away
- **Hosted Sync** - One daemon per machine writes the lists and syncs them through a small server you deploy; offline edits catch up on reconnect (see [Daemon and Hosted Sync](#daemon-and-hosted-sync))
- **Discord** - A private Discord app with a live board of your current list, `/doit` commands, Save to doit on any message, and a feed of Claude's changes, served by the same server

## Quick Start

### Installation with Lazy.nvim

```lua
return {
    "bearded-giant/doit",
    config = function()
        require("doit").setup()
    end,
}
```

### Basic Usage

1. **Open todos**: `:Doit` or `<leader>td`
2. **Add a todo**: Press `n` in the todo window
3. **Toggle status**: Press `x` on a todo
4. **Open notes**: `:DoItNotes` or `<leader>dn`

## Installation Options

### Prerequisites

- Neovim `>= 0.10.0`
- [Lazy.nvim](https://github.com/folke/lazy.nvim) as your plugin manager

### Full Framework (Recommended)

```lua
return {
    "bearded-giant/doit",
    config = function()
        require("doit").setup({
            modules = {
                todos = { enabled = true },
                notes = { enabled = true }
            }
        })
    end,
}
```

### Standalone Modules

Use individual modules without the framework:

```lua
-- Just todos
return {
    "bearded-giant/doit",
    config = function()
        require("doit_todos").setup()
    end,
}

-- Just notes
return {
    "bearded-giant/doit",
    config = function()
        require("doit_notes").setup()
    end,
}

-- Calendar (v2.0) - macOS only, requires icalbuddy
return {
    "bearded-giant/doit",
    config = function()
        require("doit").setup({
            modules = {
                calendar = { enabled = true }
            }
        })
    end,
}
```

## Commands & Keybindings

See [**Complete Keybindings Reference**](docs/KEYBINDINGS.md) for all commands and keyboard shortcuts.

### Quick Reference

**Framework Commands:**

- `:DoItDashboard` - Open main DoIt dashboard
- `:DoItPlugins list` - List installed modules
- `:DoItPlugins info <module>` - Show module details

**Module Commands:**

_Todos:_

- `:DoIt` - Open main todo window
- `:DoItList` - Quick todo list (floating)
- `:DoItLists` - Manage multiple todo lists

_Notes:_

- `:DoItNotes` - Open notes window
- `:DoItNotesNew` - Create new project note
- `:DoItNotesSearch` - Search across notes

_Calendar (macOS only):_

- `:DoItCalendar` - Toggle calendar window
- `:DoItCalendarDay` - Open in day view
- `:DoItCalendar3Day` - Open in 3-day view
- `:DoItCalendarWeek` - Open in week view

**Keys in the todo window** match the tmux manager, so the same habits work in both:

| Key | Action |
|-----|--------|
| `n` | New todo (in the Notes section: new note) |
| `<CR>` | Open the todo's text and details in an editor buffer; on a note row, the note |
| `s` / `x` / `X` | Start / complete / revert to pending |
| `e` / `N` / `P` | Edit text / edit details / set priority |
| `g` | Notes picker; on a todo row it shows that todo's notes, and `n` there adds a linked one |
| `d` / `D` / `u` | Delete / clear completed / undo the last status change or delete |
| `K` / `J` | Move up / down within the group |
| `[` / `]` | Jump section down / up (lands on Notes too) |
| `h` / `S` | Due date / sequence |
| `t` / `c` / `/` | Tag filter / clear it / search and jump |
| `l` / `L` / `m` | Switch list / list manager / move todo to another list |
| `y` / `<C-y>` / `i` / `Y` | Copy text / details / id / list name |
| `a` | Child todo under the current one (nvim only) |
| `?` / `q` | Full help / close |

In the editor, `:w` saves and `q` saves and closes. The first lines hold the todo text (or the note title), then a marker line, then the details (or note body).

The keybindings documentation is auto-generated from a central source to ensure consistency. Run `make update-help` to regenerate after changes.

## Modules

### Todos Module

The todos module provides task management functionality:
[Full Documentation](docs/modules/todos.md)

- Create, edit, and organize to-dos
- Nested subtasks, rendered indented under their parent
- Tag-based filtering and organization
- Priority-based sorting
- Due dates with calendar integration
- Time estimation tracking
- Import/export capabilities

### Notes Module

The notes module provides project-specific notes:
[Full Documentation](docs/modules/notes.md) | **Work in Progress**

- Project-specific notes based on Git repository
- Global notes mode for system-wide documentation
- Markdown syntax highlighting
- Floating window interface
- Automatic saving

### Calendar Module (v2.0)

The calendar module provides macOS calendar integration:
[Full Documentation](lua/doit/modules/calendar/README.md) | [Module Docs](docs/modules/calendar.md)

- **icalbuddy Integration**: View events from macOS Calendar app
- **Multiple Views**: Day, 3-day, and week views
- **Smart Parsing**: Handles 100% of icalbuddy event formats
- **UTF-8 Support**: Correctly displays special characters
- **Auto-refresh**: Updates when switching views
- **All Calendar Sources**: iCloud, Google, Exchange support

_Note: Requires macOS with icalbuddy installed (`brew install icalbuddy`)_

## Documentation

- **User Guide**: See `:help doit` in Neovim
- **Framework Documentation**: `:help doit-framework`
- **Developer Documentation**: [docs/](./docs/) directory
- **API Reference**: `:help doit-api`

## Configuration

The Neovim plugin uses a nested configuration structure that separates core framework settings from module-specific options. This makes it easier to navigate and customize.

### Configuration Structure

```lua
require("doit").setup({
    -- Core framework settings
    development_mode = false,
    quick_keys = true,
    timestamp = { enabled = true },
    lualine = { enabled = true, max_length = 30 },
    project = {
        enabled = true,
        detection = { use_git = true, fallback_to_cwd = true },
    },

    -- Module configurations
    modules = {
        todos = {
            enabled = true,
            ui = {
                window = {
                    width = 55,
                    height = 20,
                    border = "rounded",
                },
                -- More UI settings...
            },
            formatting = {
                pending = { icon = "○" },
                in_progress = { icon = "◐" },
                done = { icon = "✓" },
            },
            priorities = {
                { name = "critical", weight = 16 },
                { name = "urgent", weight = 8 },
                { name = "important", weight = 4 },
            },
            -- More todos settings...
        },
        notes = {
            enabled = true,
            ui = {
                window = {
                    -- Absolute sizing
                    width = 80,   -- columns
                    height = 30,  -- lines
                    -- Or relative sizing
                    relative_width = 0.6,   -- 60% of screen
                    relative_height = 0.6,  -- 60% of screen
                    use_relative = true,    -- toggle mode
                    position = "center",    -- or top-left, bottom-right, etc.
                },
            },
            storage = {
                path = vim.fn.stdpath("data") .. "/doit/notes",
                mode = "project", -- or "global"
            },
            -- More notes settings...
        },
    },
})
```

### Key Configuration Points

- **Core settings** (top level): Framework-wide configurations like `development_mode`, `lualine`, and `project` detection
- **Module settings** (`modules.todos` and `modules.notes`): Specific to each module, organized into logical groups like `ui`, `storage`, `formatting`, etc.
- **Backward compatibility**: The plugin maintains support for the legacy flat configuration structure

For a complete list of all configuration options with detailed descriptions, see [`lua/doit/config.lua`](./lua/doit/config.lua).

Also see `:help doit-configuration` in Neovim for interactive documentation.

## Lualine Integration

The Neovim plugin provides several lualine components to display todo information in your statusline:

```lua
require("lualine").setup({
  sections = {
    lualine_c = {
      -- Show current list and todo count
      { require("doit").lualine.current_list },

      -- Show todo statistics (done/in-progress/pending)
      { require("doit").lualine.todo_stats },

      -- Show active (in-progress) todo
      { require("doit").lualine.active_todo },

      -- Show sync trouble (offline, queued, conflicts); empty when all is well
      { require("doit").lualine.sync_badge }
    }
  }
})
```

Available components:

- `current_list` - Shows current list name and todo count: `📋 work (5)`
- `todo_stats` - Shows todo statistics: `✓3 ◐1 ○2` (done/in-progress/pending)
- `active_todo` - Shows the current in-progress todo (if any)
- `sync_badge` - Shows `offline`, `queued N`, or `conflicts N` when the daemon syncs with a server and something needs you; empty otherwise (see [Daemon and Hosted Sync](#daemon-and-hosted-sync))

## Tmux Integration (Optional Add-on)

> **Note**: The tmux integration is a separate, optional add-on that shares data with the Neovim plugin. You can use the Neovim plugin without tmux, or use both together for a seamless experience across your terminal workflow.

The tmux add-on provides todo management directly from tmux, with status bar integration and an interactive fzf-based manager. Changes sync automatically between Neovim and tmux.

### Prerequisites

- [tmux](https://github.com/tmux/tmux) with [TPM](https://github.com/tmux-plugins/tpm)
- [fzf](https://github.com/junegunn/fzf) for interactive mode
- [jq](https://stedolan.github.io/jq/) for JSON parsing
- [Node.js](https://nodejs.org) 22 or newer for the daemon every write goes through (see [Daemon and Hosted Sync](#daemon-and-hosted-sync))

### Installation

Add to your `tmux.conf`:

```bash
set -g @plugin 'bearded-giant/doit'
```

Then install with `prefix + I`.

### Keybindings

**With prefix key (`prefix + d + ...`):**

| Key | Action                    |
|-----|---------------------------|
| `t` | Quick todo popup          |
| `i` | Interactive manager (fzf) |
| `x` | Toggle current todo done  |
| `n` | New todo                  |
| `N` | Start next pending todo   |
| `l` | Switch lists (links the current window) |
| `L` | List manager              |
| `d` | Daily list popup (pinned to `daily`) |

**Direct shortcuts (Alt+Shift):**

| Key           | Action              |
|---------------|---------------------|
| `Alt+Shift+T` | Quick todo popup    |
| `Alt+Shift+I` | Interactive manager |
| `Alt+Shift+X` | Toggle todo done    |
| `Alt+Shift+N` | New todo            |
| `Alt+Shift+L` | Switch lists        |
| `Alt+Shift+D` | Daily list popup    |

**In interactive manager:**

| Key       | Action                |
|-----------|-----------------------|
| `Enter`   | Open item/note in nvim (view, edit its note) |
| `s`       | Start (in-progress)   |
| `x`       | Complete (done)       |
| `X`       | Revert to pending     |
| `n` / `p` | New todo (in the Notes section: new note) / paste new from clipboard |
| `e`       | Edit todo text        |
| `P`       | Set priority          |
| `N`       | Edit note (description) |
| `g`       | Notes modal (on a todo row: the notes linked to it; `n` adds a linked note, `l` links one, `a` shows all) |
| `K`/`J`   | Reorder (a parent moves with its subtree) |
| `[`/`]`   | Jump section down/up  |
| `m`       | Move todo to another list |
| `l` / `L` | Switch list / list manager |
| `t` / `c` | Filter by #tag / clear filter |
| `h`       | Set or clear due date |
| `S`       | Set or clear sequence (run order across priorities) |
| `/`       | Search                |
| `d` / `D` | Delete todo / clear all completed |
| `u`       | Undo last delete      |
| `E`       | Export pending to markdown |
| `O`       | Send to Obsidian daily note |
| `y` / `Y` | Copy todo text / list name |
| `i`       | Copy item id (the MCP resolves it across lists) |
| `?`       | Show help             |
| `q` / `Esc` | Back to lists / quit |

In create/edit mode: type text, Enter twice to save, Esc to cancel.

### Configuration

```bash
# Change the prefix key (default: d)
set -g @doit-key "t"

# Disable Alt+Shift shortcuts
set -g @doit-alt-bindings "off"

# Use $EDITOR (nvim, vim) for create/edit instead of inline input
set -g @doit-use-editor "true"

# Interactive manager and list switcher/manager popup size (default: 80% x 80%)
# Accepts absolute cells ("120") or terminal-relative percentages ("80%")
set -g @doit-interactive-popup-w "80%"
set -g @doit-interactive-popup-h "80%"

# Where `E` writes markdown exports (default: the popup's working directory)
set -g @doit-export-dir "~/notes/exports"

# Per-project lists: a pane inside a git repo uses a list named after the
# repo directory, created on first use (default: off)
set -g @doit-project-lists "on"
```

### Window-Linked Lists

Each tmux window can hold its own active list, so worktrees opened as windows of one session each keep their own todos. The link lives on the window itself as the `@doit-window-list` tmux option, so it follows the window through renames, moves to another session, and session renames, and two windows with the same name keep separate lists. A copy goes to `session.json` (`sessions: {"<tmux session>:<window name>": "<list>"}`); after a tmux restart each window takes back the link saved under its name, and the plugin's `window-renamed`, `session-renamed` and `window-linked` hooks keep that copy on the current name. Every surface resolves the active list through the same chain:

1. `DOIT_ACTIVE_LIST` environment override
2. The current tmux window's link
3. Per-project derivation (`@doit-project-lists`, opt-in)
4. `daily`

An unlinked tmux window always lands on `daily`, never on whichever list was switched to last elsewhere. Outside tmux the window step is skipped and the global `.active_list` pointer takes the place of `daily` (falling back to `daily` when unset).

Links from older versions bound whole tmux sessions. When the plugin loads, each running window of such a session that has no link of its own takes the session's list, and the session entry goes away, so no window changes list on upgrade.

The MCP server is the exception. Links track what you are looking at, which is rarely the list a model's work belongs to, so the server ignores them and the global pointer: a call without `list` goes to `DOIT_ACTIVE_LIST` when set, else `daily`. Model sessions pass `list` explicitly for project work.

In the list switcher (`prefix + d + l`), `Enter` links the selected list to the current window (and refreshes the global pointer). In the list manager (`prefix + d + L`, or `L`/`q` from the interactive manager), `Enter` opens the list to view and edit without touching any link, and `l` does the linking instead. In both, `g` sets the global pointer only, and `u` unlinks the current window (in the switcher these are `ctrl-g` and `ctrl-u`, so plain letters keep filtering as you type). Rows show which windows link each list as `session:window`, with dead windows dimmed, and `daily` stays pinned to the top with its pending count. A list holding open items past their due date is badged `!N overdue` (the preview repeats the count), and the nvim list manager badges the row `!M name (N todos)` in red. `prefix + d + d` (or `Alt+Shift+D`) opens the interactive manager pinned to `daily` from any window without touching any link. The Neovim list manager (`L`) uses the same keys: `Enter` opens without touching links, `l` links, `g` sets the global pointer, `u` unlinks, and rows show linked windows plus a `[here]` tag on the list this window links.

### List Source

If Claude Code sessions make a list per repo or feature, those lists pile up fast and bury yours. So every list is either yours or Claude's. A list is yours when its `_metadata.source` is `"user"`, and `daily` always is. Everything else counts as Claude's, unflagged lists included, so session lists stay out of your way without anyone stamping them. Lists you create in the tmux list manager or in Neovim get stamped as yours.

One view filter (`source_filter` in `session.json`: `all`, `mine`, or `claude`, unset means `all`) drives every list view, so flip it anywhere and the rest follow. It only changes what the views show. Active-list resolution, window links, and the MCP server ignore it, so a Claude session can still work in any list, yours included.

| Surface | Cycle the view | Mine/claude view | Flip a list mine/claude |
|---------|----------------|------------------|-------------------------|
| Pane board (tmux popup or WezTerm split) | `s` | `m` | `S` on a list row |
| tmux list manager (`prefix + d + L`) | `s` | `m` | `S` |
| tmux list switcher (`prefix + d + l`) | `ctrl-s` | `ctrl-t` | `ctrl-f` |
| Neovim list manager (`L`) and move picker (`m`) | `s` | `m` | `S` |
| MCP server | `set_source_filter` | `set_source_filter` | `set_list_source` |

Cycling walks all, mine, claude. The mine/claude key skips all and jumps straight between the two, landing on mine when the view was all.

Your lists carry a green `mine` tag after the name in every list view, `daily` included. The list manager and switcher always show the active list, even when the view would hide it.

### Status Bar Integration

If using [bearded-giant-tmux](https://github.com/bearded-giant/bearded-giant-tmux) theme, add `todo` to your status modules:

```bash
set -g @bearded_giant_status_modules_right "meetings todo"
```

For other themes, use the status script directly:

```bash
set -g status-right "#(~/.tmux/plugins/doit/tmux/scripts/todo-status.sh #{window_id})"
```

Passing `#{window_id}` lets the status segment resolve the window's linked list; status commands run without a client context, so the script cannot discover the window on its own. By hand, any tmux target works as the argument, such as `'work:api'`.

When the daemon syncs with a server, the segment ends with `[offline]`, `[queued 3]`, or `[conflicts 1]` while something needs you, and shows nothing extra otherwise.

### Pane Board

The chip shows one window at a time. If you run a few Claude Code sessions side by side, `tmux/scripts/todo-board.sh` shows them all at once, plus every list. The top section has one row per pane with `@claude_state` set, grouped by session: its status glyph, window, list, and that list's in-progress item. The glyphs follow the usual claude strip rules (busy, ask, ready, error, age, low context). A pane's list is its `@doit-pane-list` option, then its window's link, then `daily`, so two Claude panes sharing a window each keep their own list. Your Claude Code hooks set both pane options; a SessionStart hook can run `tmux set -p -t "$TMUX_PANE" @doit-pane-list <list>`.

Below that comes every list in three groups, `daily` first in whichever group it lands in and the rest by name. ACTIVE holds lists with an in-progress item, shown underneath. OPEN holds lists with open items but nothing in progress, and lists sharing a first dash segment (`auth-*`, `merchant-mcp-*`) fold into one row until you open it. EMPTY is a single line naming the lists with nothing open, and it opens like a fold. A list a Claude pane is working on is left out, since its row is already up top (`daily` always stays). Open counts sit in one aligned column, and the windows linked to a list show only while its row is selected.

Rows are never cut short. The screen is a window onto the whole board, so long rows scroll sideways and a long board scrolls down, with a footer showing where you are. `/` filters as you type, matching list names and item text. A list that matches only on item text shows just those items, and folds open flat while a filter is on.

| Key | Does |
|---|---|
| up/down, `j`/`k` | move the selection |
| enter, click | on a Claude row, switch the tmux client to that pane; on a list, show all its open items; on a fold, open it; on an item, open the todo manager for its list with that item under the cursor |
| `e`, right-click | open the todo manager for the selected list |
| `L` | open the list manager on the selected list (rename, delete) |
| `a` | open or close every list and fold |
| `/` | filter; enter keeps it, esc clears it |
| left/right, `h`/`l`, sideways wheel | scroll sideways |
| wheel, `ctrl-d`/`ctrl-u`, `g`/`G` | scroll down and up |
| `q` | quit |

The board runs outside tmux, so you can park it in a terminal split next to the tmux client and leave it open. It redraws only when something changes, and `--once` prints the whole board without the viewport. A jump moves the tmux client in the pane to the board's right and focuses it, or the most recently active client when there's no WezTerm. Here's a WezTerm key that opens it on the left and closes it again:

```lua
{
  key = "d",
  mods = "CMD|SHIFT",
  action = wezterm.action_callback(function(_, pane)
    local tab = pane:tab()
    if not tab then return end
    for _, p in ipairs(tab:panes()) do
      if p:get_user_vars().doit_board then
        p:send_text("q")
        return
      end
    end
    pane:split({
      direction = "Left",
      size = 0.2,
      args = { "/bin/bash", "-lc", wezterm.home_dir .. "/.tmux/plugins/doit/tmux/scripts/todo-board.sh" },
    })
  end),
},
```

The managers open as popups on the tmux client next to the board, so complete, delete, and the rest work exactly as they do from `prefix + d`. Both take a starting point if you want the same jump elsewhere: `todo-interactive.sh --list <name> --item <id>` and `todo-list-manager.sh --select <name>`.

The board marks its pane with the `doit_board` user var, which is how the key finds it again. Set `config.swallow_mouse_click_on_pane_focus = false` so the first click on the board jumps instead of only focusing it.

## MCP Server (Claude Code Integration)

doit includes an MCP server that exposes your todo lists to [Claude Code](https://claude.ai/code) and other MCP-compatible tools. This lets you read, create, update, and search todos without leaving your AI coding session.

### Setup

```bash
npm install
claude mcp add --scope user doit -- node /path/to/doit/packages/cli/doit-mcp.js
```

The MCP process is a thin bridge: it reads the list files and hands every write to the daemon (see [Daemon and Hosted Sync](#daemon-and-hosted-sync)), so a model's edits get the same timestamps, twins, and sync as yours. Start the daemon once per machine with `doit daemon install`.

If you configured a custom storage path in your Neovim setup (via `modules.todos.storage.save_path`), export `DOIT_DATA_DIR` to match before you run `doit daemon install` and the `claude mcp add` above; both record it.

### Available Tools

Todo items:

| Tool | Description |
|------|-------------|
| `list_todos` | List items from a list, filtered by status, priority, #tag, due date, `worktree` and/or `feature` |
| `get_todo` | Fetch one item by id from whichever list holds it, no list name needed, with the list notes linked to it |
| `search_todos` | Fuzzy search every list, best matches first: each word must appear in the item text, its notes, or its list name, or as an abbreviation of the text |
| `list_tags` | List the inline #tags on a list, with usage counts |
| `add_todo` | Create a todo, composing the text from `type`, `deps`, and an auto-assigned rank. Takes `due`, `parent` (nest under another item), `sequence`, `worktree` and `feature` (which checkout and feature the item belongs to), and `owe` (also write a linked twin into `daily`) |
| `update_todo` | Edit text, description, status, priority, due date, order, `sequence`, `parent`, `worktree`, or `feature`. Needs an id |
| `sequence_todos` | Set a list's whole run order in one call from ranks or ids. Everything not named loses its sequence |
| `start_todo` | Mark an item in progress. Fuzzy text query; one item runs at a time per worktree |
| `complete_todo` | Mark an item done. Fuzzy text query; with no args it looks at in-progress items |
| `revert_todo` | Send an item back to pending |
| `delete_todo` | Delete an item, keeping it in `_metadata.deleted_todos` for undo |
| `clear_done` | Delete every completed item in a list, keeping the last 10 for undo |
| `dedupe_todos` | Remove items whose text matches after normalization. Dry run by default |
| `move_todo` | Move an item to another list. It takes that list's next rank; deps that pointed into the old list drop off and get recorded in its description |

Ids are global. Copy one from the tmux item view (`i`) or the nvim item view
(`y`), paste it at the model, and `get_todo`, `start_todo`, `complete_todo`,
`revert_todo`, `update_todo`, `add_note`, `delete_todo` and `move_todo` all
find the list that holds it.

Owed items. `add_todo` with `owe: true` is for actions only the user can do
on a project and that something waits on right now: a console or vault
setting, a credential, a message to someone. Routine flow (merging or
reviewing an MR, tagging a release, resuming a session) stays out, so `daily`
reads as signal. It writes the item on the
project list as `[type] N. owed in daily #M: ...` and a twin on `daily` as
`[type] M. <project list>: ...`. Each carries a `twin` field and a first
description line pointing at the other, so `daily` collects what you owe across
every project and each project list still shows it. `complete_todo`,
`revert_todo`, `delete_todo`, `move_todo`, `rename_list`, and `update_todo`'s
done / priority / due keep both twins in step, and every surface (nvim, tmux,
Discord, the CLI) goes through those same tools. Twins are deleted together, however
the delete happens: `delete_todo` on either side, `clear_done`, a duplicate
`dedupe_todos` drops, or deleting a project list. Undo of a single delete brings
the twin back too. Since `daily` holds every twin, it cannot be deleted or
renamed. The tmux and nvim views of `daily` show only items checked off
today; older done items stay in the file (and in `list_todos`), just hidden.
Other lists show every done item.

Notes. Two different things share the word: `add_note` writes the description on a todo item, while the `*_note` tools manage standalone list-scoped notes.

| Tool | Description |
|------|-------------|
| `add_note` | Write a note onto a todo item. Appends by default; `mode='replace'` overwrites |
| `list_notes` | List the standalone notes on a list, returning titles, ids, and each note's linked todos |
| `get_note` | Read one list note in full, with its linked todos |
| `create_note` | Create a list note; `todo_ids` (ranks or ids) links it to todos on the list |
| `update_note` | Update a list note's title and/or body. Replaces by default; `mode='append'` adds; `todo_ids` replaces its linked todos, `[]` clears |
| `delete_note` | Delete a list note, keeping the last 10 for undo |

Lists:

| Tool | Description |
|------|-------------|
| `list_lists` | Show all lists, which one is active, which tmux windows link each, and whose each is (`[mine]` or `[claude]`). `source` narrows it to `mine` or `claude` |
| `set_list_source` | Mark a list as yours (`user`) or Claude's (`mcp`). See [List Source](#list-source) |
| `set_list_mirror` | Show a list in Notion or take it out. See [Notion](#notion) |
| `set_source_filter` | Set the shared view filter (`mine`, `claude`, `all`) the tmux and nvim list views follow |
| `switch_list` | Change the active list. Inside tmux it links the current window and updates the global pointer; `scope` narrows the write to `window` (or its older name `session`) or `global` |
| `create_list` | Create a new empty list, with `mirror: true` to show it in Notion from the start. It links nothing; `switch_list` does that |
| `rename_list` | Rename a list. Switch away from it first |
| `merge_list` | Move every item and list note from one list into another, for folding an old feature list into its repo list. Moved items get fresh ranks with their deps remapped, owed twins and tmux window links follow, and `worktree` / `feature` get stamped on items that have none. The source is left empty for you to delete |
| `delete_list` | Delete a list. Switch away from it first. The file moves to `deleted/<list>-<epoch>.json` in the data dir, and owed twins on other lists are deleted with it |

### Item Text Convention

Items the MCP server creates get a scannable title instead of a bare sentence:

```
claude: [gate] 41. pre-store gate check (dep on #40)
```

You pass `type` (a short free-form tag like `gate`, `decision`, `bug`) and `deps` (the rank numbers of blocking items) as params — the server composes the final text. The rank number is assigned automatically from the highest one already in the list and never changes while the item stays on that list, so deps and `#N` references stay valid. It's a handle, not the work order. When items need to run in a set order, give them a sequence (`sequence_todos`, or `S` in nvim and tmux). Sequenced pending items get their own Sequence section above the priority groups and run in that order no matter their priority, and `/burn`-style workers see them first in `list_todos`. `update_todo` keeps an item's rank when you rewrite its text, and takes `type` / `deps` to retype or re-point it later. The `claude:` burn-down marker carries over too, so pass `claude: false` to drop it once an item is no longer model work. Composing is idempotent, so prefixes never stack.

One repo list can serve several checkouts at once. Pass `worktree` (the git worktree's directory name) and `feature` on `add_todo` and they're stored as fields, not text, and every tool's output shows them as `[wt:...] [feat:...]`. `start_todo` only stops the running item in the same worktree, so two sessions in two worktrees each keep their own, and `list_todos` filters on either field. An owed item's `daily` twin carries both.

Keep the body a short label, 40 characters or so, because it's what the tmux chip and the board show. Paths, commands, sub-steps, and the reasoning go in the item's description, and the tool docs ask models for exactly that.

Every item the server writes also gets `source: "mcp"`. Both views use that (or, for older items, the title shape above and owed-twin links) to split a mixed list into a `Mine` block on top and a `Claude` block below, so the things you typed or imported from a vault note don't get buried under a pile of owed items. Lists with only one kind of item look the same as before.

Duplicate detection strips that whole wrapper before comparing, so an item you typed in Neovim as `buy milk` matches the one MCP stored as `claude: [chore] 3. buy milk (dep on #1)`. Comparison ignores the `claude:` marker, the `[type]` tag, the rank prefix, the `(dep on #N)` suffix, case, and whitespace. A `[[note link]]` prefix is not a type tag and survives, and a number without a following space (`3.buy milk`, `1.5x throughput`) is not a rank. When duplicates are collapsed the copy carrying real notes wins, and the rest go to the undo stack — `<leader>D` in Neovim confirms first, and `dedupe_todos` is a dry run unless you pass `dry_run:false`.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `DOIT_DATA_DIR` | `~/.local/share/nvim/doit` | Data directory path |
| `DOIT_STATE_DIR` | `~/.local/state/doit` | The daemon's socket, lock, token, and sync state; never inside the data dir |
| `DOIT_SERVER_URL` | (unset) | The sync server. Unset, the daemon runs local-only and queues nothing |
| `DOIT_SYNC_INTERVAL_MS` | `10000` | How often a syncing daemon pulls when nothing is queued. Edits made on the machine still push at once, and `doit sync pull` pulls on demand |
| `DOIT_HOST` | the hostname | Name this machine's edits carry on the server |
| `DOIT_ACTIVE_LIST` | (unset) | Override active list name. Wins over window links and per-project derivation. The MCP server reads only this, then `daily` |

Every surface reads the same JSON files; every write goes through the daemon, so a change made anywhere shows up everywhere on the next redraw.

## Command Line

`packages/cli/cli.js` is a `doit` command for working your lists from any shell. Run it with no arguments and it walks you through it: pick a list, pick an item, pick what to do with it. Arrow keys and Enter drive every prompt, typing filters whatever is on screen, and Esc backs out a level. It writes through the same handlers as the MCP server, so owed twins, timestamps, and validation behave the same. Items you add are yours (`source: "user"`, no rank prefix), same as typing them in Neovim or tmux.

```bash
npm install
ln -s "$PWD/packages/cli/cli.js" ~/.local/bin/doit    # or anywhere else on your PATH
```

| Command | What it does |
|---------|--------------|
| `doit` | Pick a list, then browse and edit its items |
| `doit open [list]` | Browse one list |
| `doit find <text>` | Fuzzy search every list (same matching as `search_todos`), best matches first, then open one |
| `doit lists [filter]` | Print every list with open counts and what's in progress. `--mine` or `--claude` narrows it |
| `doit list add <name>` | Create a list |
| `doit list rename <old> <new>` | Rename a list |
| `doit list rm <name>` | Delete a list. It moves to `deleted/` in the data dir |
| `doit list use <name>` | Make it the current list. Inside tmux that links the window |
| `doit ls [list]` | Print a list's items, in progress and priorities first. `-a` includes done ones |
| `doit add [text]` | Add an item to the current list. With no text it asks for the list, title, and priority. Takes `-l`, `-t` (type), `-p` (priority), `--due`, `-d` (details), `--parent`, `--start` |
| `doit show <item>` | Print an item with its notes |
| `doit edit <item>` | Open the item's menu, or change it right away with `--title`, `-p`, `--due`, `-t`, `-d` |
| `doit note <item> [text]` | Append a note. With no text it opens `$EDITOR`, or reads stdin when piped |
| `doit start <item>` | Start an item. `done` and `reopen` work the same way |
| `doit mv <item> [list]` | Move an item to another list |
| `doit rm <item>` | Delete an item. It asks first; `-y` skips that |

An `<item>` is an id (the one the tmux and nvim item views copy), a `#rank` on the current list, or a few words from its text. Words matching more than one item get you a picker, or an error listing the ids when nothing can prompt. Leave `<item>` off and you pick one from the current list. The current list is whatever your tmux window shows, resolved by the same script the tmux views use. Outside tmux it's the global pointer (`doit list use` sets it), then `daily`. Pass `-l <list>` to aim anywhere else.

Inside a list, typing filters its items, and when nothing matches, Enter adds what you typed as a new item. The list also has its list notes, a done-items toggle, and list actions (make current, rename, clear done, delete). An item's menu covers start, complete, reopen, add note, edit details (your `$EDITOR` on the description), title, priority, due date, type, add subtask, move, and delete.

Nothing prompts when stdin or stdout isn't a terminal, so scripts are safe: a missing argument is an error, and deletes need `-y`.

## Daemon and Hosted Sync

Neovim, tmux, the CLI, and the MCP bridge all write through one process per machine: `doitd`, the daemon in `packages/daemon`. It owns the JSON files under the data dir, applies every edit through the same handlers, and keeps its own state (socket, lock, token, sync queue) under `DOIT_STATE_DIR`, outside the data dir. Surfaces still read the files directly, so nothing gets slower; only writes take the trip through the socket. If the daemon is down and nothing holds its lock, the `doit` command and the bridge apply the write themselves, the same way, so you are never locked out.

```bash
doit daemon install     # launchd agent on macOS, systemd user unit on Linux; starts at login
doit daemon status      # running or not, the sync state, and its settings (server, data dir, state dir)
doit daemon logs
```

### Hosted sync

With a server configured, the daemon becomes a replica: every edit applies locally first, lands in an outbox, and is pushed in order; every 10 s it pulls what other machines changed and rebuilds the affected lists with your pending edits replayed on top. Offline edits keep working and catch up on reconnect. An edit the server refuses (the item was deleted elsewhere, the list was renamed) becomes a conflict: the list goes back to the server's version right away, and `doit sync conflicts` tells you what was dropped.

The server is `packages/server`: a handful of HTTP functions for Vercel over a Postgres database (Neon through the Vercel Marketplace, or any Postgres via `DATABASE_URL`). One deploy serves every machine you own.

1. Deploy `packages/server` (Root Directory `packages/server` in the Vercel project, Node 22) and attach a database. Set `CRON_SECRET` so only Vercel's scheduler can run the nightly prune.
2. Mint a token per machine. The first run also creates the tables:
   ```bash
   DATABASE_URL='postgres://...' node packages/server/bin/token.js add laptop
   ```
   Store the token on that machine, readable by you alone:
   ```bash
   umask 077 && printf '%s' '<token>' > ~/.local/state/doit/token
   ```
3. On the machine that already holds your lists, seed the server, then turn sync on for the daemon:
   ```bash
   doit sync import --server https://<app>.vercel.app
   DOIT_SERVER_URL=https://<app>.vercel.app doit daemon install && doit daemon start
   ```
4. On every other machine, start with an empty data dir and clone:
   ```bash
   doit sync clone --server https://<app>.vercel.app
   DOIT_SERVER_URL=https://<app>.vercel.app doit daemon install && doit daemon start
   ```

| Command | What it does |
|---------|--------------|
| `doit sync status` | Mode (local or sync), online or offline, queued edits, conflicts |
| `doit sync conflicts` | The edits the server refused, with its reason |
| `doit sync push`, `doit sync pull` | Sync now instead of waiting for the next cycle |
| `doit sync import [--server URL]` | Upload this machine's lists to an empty server and start syncing from them |
| `doit sync clone [--server URL]` | Fill an empty data dir from the server |

The same state shows in the nvim statusline (`sync_badge`), the tmux status segment, and `doit daemon status`. A quiet badge means everything is pushed and pulled.

`doit daemon install` keeps the server and pull interval the installed daemon already has, so a reinstall never changes them unless you pass new values. Turning sync off is one step: `DOIT_SERVER_URL= doit daemon install` (set, but empty). The files stay complete, so the machine keeps working on its own copy.

### Remote MCP

The server also answers MCP at `https://<app>.vercel.app/api/mcp` (streamable HTTP, stateless), so a hosted assistant that takes remote MCP connectors can work your lists without a daemon. It serves the same tools as the local bridge, and every call runs as an op on the server, so your machines pull the result like any other edit.

Auth is an API key sent as `Authorization: Bearer <token>`. Mint one per assistant with the same script you use for machines, so you can revoke it on its own, and drop it to read/write:

```bash
DATABASE_URL='postgres://...' node packages/server/bin/token.js add assistant
DATABASE_URL='postgres://...' node packages/server/bin/token.js scope assistant rw
DATABASE_URL='postgres://...' node packages/server/bin/token.js revoke assistant
```

A new token is `full`: every list and every tool, deletes included. An `rw` token reads and edits items but can't delete items or notes, clear or dedupe a list, rename, merge, or delete lists, or turn a list's Notion mirror on or off; those tools don't show up in its MCP tool list, `/api/ops` refuses them, and `/api/sync/import` turns it away. Re-minting a token keeps its scope. Changes made through either kind count as model changes, so they show in the Discord feed alongside Claude's.

### Discord

The server also hosts a single-owner Discord app. It runs over HTTP only: Discord posts each command and button click to the server, so there's no bot process to keep alive. Set it up once:

1. In the Discord Developer Portal, create a new application and copy its Application ID and Public Key from General Information.
2. On the Installation tab, turn on Guild Install and User Install and set Install Link to None. On the Bot tab, reset and copy the token, turn Public Bot off, and leave the three privileged intents off.
3. Add the bot to your server with `https://discord.com/oauth2/authorize?client_id=<APP_ID>&integration_type=0&scope=bot+applications.commands&permissions=3072`, then install the commands to your own account with `https://discord.com/oauth2/authorize?client_id=<APP_ID>&integration_type=1&scope=applications.commands`.
4. Make two channels, one for the board and one for the feed, give the bot View Channel and Send Messages in both, and copy their ids (Developer Mode, then right-click the channel, Copy Channel ID). Keep them private if anyone else is in the server; the buttons only answer you either way, but the channels show your items.
5. On the Vercel project, set `DISCORD_APP_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_OWNER_ID` (your Discord user id), `DISCORD_BOARD_CHANNEL`, `DISCORD_FEED_CHANNEL`, and `DOIT_TZ` (an IANA zone for timestamps), then deploy.
6. Under General Information, set the Interactions Endpoint URL to `https://<your-host>/api/discord/interactions`. Discord checks the route before it saves.
7. Register `/doit` and Save to doit with `DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... node packages/server/bin/discord-commands.js`.

Every request is checked against the public key, and anyone but the owner gets "This app is private." Until `DISCORD_BOT_TOKEN` is set, the board, the feed, and the digest stay quiet.

`/doit` works in your server, in the bot's DM, and anywhere else in Discord once it's installed to your account. Replies are visible to you only. The `item` and `list` options suggest as you type, so you can pick the exact item before you send:

| Command | What it does |
|---------|--------------|
| `/doit help` | Every command |
| `/doit use <list>` | Switch the current list and show its items |
| `/doit ls [list]`, `/doit lists`, `/doit find <query>` | Read lists and search |
| `/doit add <text> [priority] [list] [due]` | Add an item; `!` (important), `!!` (urgent), `!!!` (critical), `@list`, and `due:YYYY-MM-DD` work inside the text too |
| `/doit done\|start\|reopen\|rm <item>` | Change status or delete (`rm` asks with a button first) |
| `/doit mv <item> <list>`, `/doit note <item> <text>` | Move, or append a note |
| `/doit list add\|rename\|rm` | Manage lists |
| `/do <line>` | The same verbs typed as one line, like the CLI: `/do renew cert !! @auth` adds (a line with no verb adds too), `/do done renew @auth`, `/do mv renew @proj`, `/do note #3 called them` |

The current list starts as `daily`. `ls`, `add`, and `#rank` refs use it when you name no list, and every reply starts with it (`daily › Added ...`), so you always know where you are. If the current list is renamed or deleted, commands fall back to `daily` until you pick another.

An `<item>` you type instead of picking is a `#rank`, an id, or words from its text; several matches come back as buttons, or for `note` as a list to pick from. Items made from Discord are yours (no rank prefix), like the ones you type in Neovim.

The board channel holds one message that mirrors the current list in the same order Neovim uses, 25 items a page. It's edited in place whenever that list changes, from any machine or surface, and posted again if you delete it. The first 10 rows on each page have their own Done button. Pick another list from its menu to switch (commands follow), pick any item to see all of it privately with Done, Start or Stop, Edit, and Delete buttons (Delete asks first), or hit Add item for a form with title, list, priority, due date, and notes. Changing the list in Edit moves the item. Notes longer than the form's 4,000 characters stay as they are when you save.

Save to doit sits in the Apps menu of any message, in your server or anywhere else you've installed the app. It opens the same form with the message's first line as the title and its text plus a link back to it as notes, aimed at `daily`.

Claude's changes land in the feed channel: one message per machine and list per minute, edited as more changes come in, one line per item. Each item Claude says you owe gets its own message with Done, Start, and Notes buttons, and that message follows the item when you finish it anywhere else. On weekday mornings the app DMs you what's pending on `daily`.

### Notion

The server can keep lists in Notion too, as rows you edit like any other database. `daily` is always there; any other list joins with `set_list_mirror` (or `create_list` with `mirror: true`), or when you add it as a row in Notion. Open items show, plus the ones finished in the last week.

It works both ways. Tick an item off, rename it, set a priority or a date, rewrite its text, move it to another list, add a row or trash one, and the matching doit tool runs, so the change shows up in Neovim, tmux, and Discord like any other. Trash more than five rows at once and doit deletes none of them; it says so in the Discord feed and waits for you to sort it out. Trashing a list's row only stops mirroring that list.

Some things never leave doit: items typed `sec` or `security`, everything on a list named `security-tickets`, and any item whose text looks like it holds a credential. Their rows carry a title and a link, nothing else.

1. In Notion, make a page to hold the two databases. `Lists` needs Name (title), Mirror (checkbox), Open count (number), and doit id (text). `Items` needs Title (title), List (relation to `Lists`), Type (select), Status (status: Open, In progress, Done), Priority (select: Critical, Urgent, Important), Due (date), and doit id (text).
2. Create an internal connection at `https://www.notion.so/profile/integrations` that can read, insert, and update content, and share that one page with it.
3. Run `DATABASE_URL='postgres://...' node packages/server/bin/token.js list` once; it adds the table the mirror needs.
4. On the Vercel project, set `NOTION_TOKEN`, `NOTION_LISTS` and `NOTION_ITEMS` (the two data source ids), and `DOIT_WEB_URL` if you run the web app, then deploy. The first pass fills both databases.
5. Add a webhook subscription to the connection with the URL `https://<your-host>/api/notion/webhook` and the page events (created, properties updated, content updated, moved, deleted, undeleted). Notion posts a token to that URL. Read it with `select value from settings where key = 'notion_webhook_pending'`, paste it into Notion, set it as `NOTION_WEBHOOK_SECRET`, and deploy again.
6. If you want a list grouped by what's active and then by priority, add a `Group` formula to `Items`: `ifs(prop("Status") == "In progress", "Active", empty(prop("Priority")), "Default", format(prop("Priority")))`. Group the view by it and drag the groups into order: Active, Critical, Urgent, Important, Default. The mirror ignores columns it doesn't know, so this one is all yours.

The webhook only says that something changed; the server then compares both sides itself. A scheduled pass every 10 minutes does the same, so an edit Notion never announced still arrives. Italics, colors, and underline don't survive in an item's text, and a row whose text holds an image or a table keeps it: doit reads the words but stops rewriting that text.

## Obsidian Vault Export

Want your lists in Obsidian, next to the rest of your notes? `packages/vault-export/vault-export.js` mirrors every list into a vault folder: one folder per list, one note per item, so you can browse items and read their notes without a popup covering your panes. A plain run is one-way: the vault copy follows the lists. Under `--watch` it goes both ways, and an edit you make to an item note in Obsidian lands in the list within a second.

```bash
node packages/vault-export/vault-export.js <vault>/doit-todos            # export once
node packages/vault-export/vault-export.js <vault>/doit-todos --watch    # keep exporting, and send note edits back to the lists
node packages/vault-export/vault-export.js <vault>/doit-todos --install  # macOS: run --watch as a launchd agent
```

`--install` writes `~/Library/LaunchAgents/com.doit.vault-export.plist` and loads it, so the export stays current across reboots. It pins the `node` binary you ran it with, so run it again after switching Node versions. Errors go to `vault-export.log` in the data directory. To remove it, run `launchctl bootout gui/$(id -u)/com.doit.vault-export` and delete the plist.

Here's what lands in the folder:

| Path | What it holds |
|------|---------------|
| `doit-todos.md` | Every list with its in-progress, pending, and done counts |
| `<list>/<list>.md` | The list's index: in progress, pending (run queue first, then priority), done, and list notes |
| `<list>/<rank>-<slug>.md` | One open item. Frontmatter carries status, priority, type, rank, due, sequence, and links to its deps and its owed twin. The body is the item's notes |
| `<list>/done/<rank>-<slug>.md` | One finished item, same shape |
| `<list>/notes/<slug>.md` | One list-level note |

File names come from the item text, so editing an item's text renames its note. The exporter only rewrites notes whose content changed, and it only deletes notes it generated (the ones with a `doit_list` key in frontmatter), so anything else you drop in the folder stays put.

What you can edit in an item note, with `--watch` running:

| In the note | What changes in the list |
|-------------|--------------------------|
| `status` in frontmatter (`pending`, `in_progress`, `done`) | The item starts, completes, or reopens, and its owed twin follows |
| `priority` in frontmatter (`critical`, `urgent`, `important`, or empty) | The item's priority |
| `due` in frontmatter (`YYYY-MM-DD`, or empty) | The due date |
| The heading, after the rank number | The item's text. Its type tag and rank stay |
| Everything under the heading | The item's notes |

Edits go through the daemon like every other write, so they get the same timestamps, twins, and sync. The note is matched to its item by the `doit_list` and `doit_id` keys in frontmatter, so renaming the file doesn't break anything. Every other frontmatter key is the exporter's to write, and so is the note of an item whose text runs over several lines: there the heading and body stay read-only, because the extra text lines and the notes share the body. If the list changed the same field after the note was last exported, the list wins. Notes you edit while no watcher is running get overwritten when it starts, and a new note you drop in a list folder is left alone rather than turned into an item.

If your vault syncs to git, think about ignoring the export folder: item notes often hold commands, hostnames, and the odd credential pasted in while working.

## Contributing

See the [developer documentation](./docs/) for:

- [Development setup and debugging](./docs/development/DEVELOPMENT.md)
- [Framework architecture](./docs/development/framework.md)
- [Module development guide](./docs/modules/)
- [Implementation notes](./docs/implementation/)

Tests run per surface: the Node packages under `packages/` use Node's built-in runner, the Neovim plugin runs in Docker, and the tmux add-on has a bash suite.

| Surface | Command |
|---------|---------|
| Node packages | `npm install && npm test` (one package: `npm test -w packages/core`) |
| Server and sync | `npm test -w packages/server -w packages/daemon`, against a local Postgres: `docker run -d --name doit-pg -p 54329:5432 -e POSTGRES_PASSWORD=doit -e POSTGRES_DB=doit postgres:16-alpine` (the database-backed files skip without one) |
| Neovim plugin | `docker/run-tests.sh` (starts a doitd in the container; the specs write through it) |
| tmux add-on | `tests/tmux/run-tests.sh` |
| Help docs | `make check-docs` |

## Roadmap

- [x] Reorder To-dos
- [x] Active To-do to Top
- [x] Project Notes
- [x] Modular Framework
- [x] To-do Categories (with filtering)
- [x] Cross-module Integration (todo-note linking)
- [x] Module Registry (internal modules)
- [x] Named (Multiple) To-do Lists
- [x] Categories View Window
- [x] External/Custom Module Loading

## Acknowledgments

doit started as a fork of [Dooing](https://github.com/atiladefreitas/dooing) by [atiladefreitas](https://github.com/atiladefreitas). Special thanks to him for creating the original plugin.

The project notes feature was inspired by maple.nvim's project notes functionality.

The framework architecture was inspired by other modular Neovim plugins like mini.nvim and snack.nvim.
