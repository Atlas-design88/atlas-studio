# Atlas Studio V1 Release Checklist

Use this before uploading Atlas Studio to GitHub.

Mark each item as:

```text
[ ] Untested
[x] Passed
[!] Failed / needs fix
```

## 1. App Startup

- [ ] `pnpm install` completes
- [ ] terminal service builds
- [ ] UI builds
- [ ] desktop shell builds
- [ ] `pnpm dev` opens Atlas Studio
- [ ] app closes cleanly
- [ ] app reopens cleanly

Commands:

```bash
pnpm --filter @atlas/terminal-service build
pnpm --filter @atlas/ui build
pnpm --filter @atlas/desktop-shell build
pnpm dev
```

## 2. Workspace

- [ ] Open Folder works
- [ ] workspace name displays correctly
- [ ] file tree loads
- [ ] file tree scrolls
- [ ] folder arrows expand/collapse
- [ ] workspace root can be selected

## 3. File Actions

- [ ] New File works with no workspace as untitled file
- [ ] Save As works for untitled file
- [ ] New File works inside workspace
- [ ] New Folder works inside workspace
- [ ] Rename file works
- [ ] Rename folder works
- [ ] Delete file works
- [ ] Delete folder works
- [ ] file tree refreshes after changes

## 4. Editor

- [ ] file opens in Monaco editor
- [ ] typing works
- [ ] Save works
- [ ] Ctrl+S works
- [ ] mouse copy works
- [ ] mouse paste works
- [ ] paste replaces highlighted text
- [ ] right-click editor menu works
- [ ] file tab shows dirty/saved state

## 5. Search

- [ ] file-name search works
- [ ] content search works
- [ ] search highlights matching term
- [ ] clicking result opens file
- [ ] content result jumps to matching line

## 6. Terminal

- [ ] terminal opens
- [ ] terminal starts in workspace folder
- [ ] `pwd` works
- [ ] `ls` works
- [ ] backspace works
- [ ] right-click copy works
- [ ] right-click paste works
- [ ] paste does not auto-run unless Enter is pressed
- [ ] terminal can be restarted
- [ ] terminal can be cleared

## 7. Model Loader

- [ ] Browse GGUF works
- [ ] selected model path displays
- [ ] llama-server auto-detects
- [ ] Load Model works
- [ ] status changes to running
- [ ] endpoint displays
- [ ] Copy Endpoint works
- [ ] Copy Launch Command works
- [ ] Unload works
- [ ] useful error appears if load fails

## 8. Chat

- [ ] chat sends to local model
- [ ] real model response appears
- [ ] chat history persists when switching tabs
- [ ] chat copy works
- [ ] chat paste works
- [ ] error appears if model is not loaded

## 9. Context

- [ ] Add Active File works
- [ ] Add Selected File works
- [ ] Clear All works
- [ ] attached file list displays
- [ ] preview displays file content
- [ ] context size estimate updates
- [ ] context panel scrolls
- [ ] model can answer using attached file content

## 10. Approved AI Actions

- [ ] model proposes create-folder action
- [ ] model proposes write-file action
- [ ] action cards appear
- [ ] preview file content works
- [ ] Apply works
- [ ] Apply All works
- [ ] Reject works
- [ ] terminal command actions require approval
- [ ] risky terminal commands show warning
- [ ] created files/folders appear in tree
- [!] After AI applies file edit, editor must refresh to show updated file without closing/reopening

## 11. Extensions

- [ ] Extensions panel opens
- [ ] Create Example Extension works
- [ ] Refresh / Validate works
- [ ] manifest validation works
- [ ] invalid permission is detected
- [ ] Edit Manifest works
- [ ] manifest paste works
- [ ] Enable works
- [ ] Disable works
- [ ] Delete Extension works
- [ ] Install from ZIP works
- [ ] Install from Folder works
- [ ] Export ZIP works
- [ ] Open Extensions Folder works
- [ ] Copy Extensions Folder Path works

## 12. Extension Commands

- [ ] Command Registry shows commands
- [ ] command requires valid manifest
- [ ] command requires enabled extension
- [ ] command requires `ui:commands`
- [ ] Run command works
- [ ] Copy Command ID works
- [ ] Copy Command JSON works
- [ ] Copy Output works

## 13. SDK Docs

- [ ] Create SDK Docs works
- [ ] README.md created in extensions folder
- [ ] SDK.md created
- [ ] API_REFERENCE.md created
- [ ] example extension appears
- [ ] example extension validates
- [ ] example command runs

## 14. Markdown Formatter Extension

- [ ] Create Markdown Formatter works
- [ ] extension validates
- [ ] extension enables
- [ ] Markdown command appears
- [ ] Markdown command runs
- [ ] active Markdown file formats correctly
- [ ] already formatted file reports no changes

## 15. Sidebar Panels

- [ ] Files panel works
- [ ] Search panel works
- [ ] Source Control panel is clear
- [ ] Run panel is clear
- [ ] Atlas AI quick panel works
- [ ] Extensions panel works

## 16. Final GitHub Release Readiness

- [ ] README.md is accurate
- [ ] EXTENSIONS.md is accurate
- [ ] RELEASE_CHECKLIST.md is complete
- [ ] no obvious dead buttons
- [ ] no broken default workflow
- [ ] no known editor regression
- [ ] no known terminal regression
- [ ] no known model loader regression
- [ ] no known extension regression
- [ ] backup created before release
