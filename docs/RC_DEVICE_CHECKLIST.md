# Release-candidate device checklist

Automated tests cover touch, IME, dictation and soft-keyboard input with simulated input and
Playwright device emulation (owner decisions 2026-12-08 and 2026-12-12). On the frozen pre-tag RC
commit, before the RC is tagged, a person repeats the parts that only real hardware can show. This
page lists those checks, the exact steps and how long they take. The
[V1 release plan](V1_RELEASE_PLAN.md#known-risks-and-manual-checks) lists them as RC checklist items:

| Checklist item | Device | Kit steps |
|---|---|---|
| Long-press block drag | one physical iPhone or iPad (the iOS Simulator is accepted by owner decision 2026-12-24), one physical Android phone (the Android Emulator is accepted by owner decision 2026-12-26) | `block-drag`, `block-drag-undo` |
| Soft keyboard replaces a selected image and types at a gap | the same two phones (the iOS Simulator's software keyboard is accepted for iOS, owner decision 2026-12-24; Gboard in the Android Emulator is accepted for Android, owner decision 2026-12-26) | `image-replace`, `image-undo`, `gap-typing` |
| macOS dictation replaces a selected image and types at a gap | **waived for V1** (owner decision 2026-12-27); optional on a Mac | `image-replace`, `image-undo`, `gap-typing` |
| Windows IME (Japanese or Chinese) replaces a selected image and types at a gap | **waived for V1** (owner decision 2026-12-23); optional on a Windows PC or VM | `image-replace`, `image-undo`, `gap-typing` |
| Native Safari clipboard and two-tab autosave | the Mac, in Safari | separate: `scripts/qualify-native-safari.mjs`, or automated with `scripts/qualify-native-safari-webdriver.mjs` ([manual clipboard qualification](MANUAL_CLIPBOARD_QUALIFICATION.md#run-the-safari-trials-automatically)) |

The phone profiles also walk through caret placement, selection handles, autocorrect and predictive
text, dictation, Japanese, Chinese and Korean IMEs, paste, the toolbar, Undo/Redo, zoom and scroll,
and the on-screen keyboard covering the editor. Those steps are not RC checklist items by themselves.
A failure in any step is triaged like any other RC finding.

**The iOS Simulator counts as proof for the physical iOS checks (owner decision 2026-12-24).** The
two iOS checklist items, `touch-block-drag-ios` (`block-drag`, `block-drag-undo`) and
`os-input-ios-keyboard` (`image-replace`, `image-undo`, `gap-typing`), may run in Safari in the iOS
Simulator on the check computer instead of on a physical iPhone or iPad. See
[iOS Simulator](#ios-simulator-safari-about-15-minutes) below.

**The Android Emulator counts as proof for the physical Android checks (owner decision
2026-12-26).** The two Android checklist items, `touch-block-drag-android` (`block-drag`,
`block-drag-undo`) and `os-input-android-keyboard` (`image-replace`, `image-undo`, `gap-typing`),
may run in Chrome with Gboard in the Android Emulator on the check computer instead of on a
physical phone. See [Android Emulator](#android-emulator-chrome-about-30-minutes) below. The
native Safari trials are unchanged.

## The kit

- `experiments/rc-device-check/`: the check page. It mounts the real local document editor from
  `@breditor/editor` (rich language 6, document selection, typing history, the standard toolbar,
  the gap cursor and the opt-in block drag handle) on a fixed seed document. Every step remounts that
  seed, except the Undo steps, which continue from the step before. For each step the page shows the
  instructions and the expected result. It has Pass, Fail, Note and Skip buttons. When you press one,
  it records the editor's own state: the Rust document JSON, the Rust selection, the Undo/Redo
  depths, an input-event log (event and input types, composition flags, short data) and, while
  typing, whether the caret stayed inside the visible viewport. It also shows an "Editor check" line
  that reads the same state. That check is a hint; your Pass or Fail is the result.
- `npm run rc:device-check` (`scripts/rc-device-check.mjs`): serves the built page on this computer
  and on the local network, and saves results that the page sends back.
- `npm run rc:device-check:record` (`scripts/record-rc-device-check.mjs`): turns the result files
  into one dated record, `docs/archive/qualification/<date>-rc-device-check.json`.

The page needs a secure context, because the editor uses `crypto.randomUUID()`. So other devices
use the `https://` address with a certificate made for this run, and this computer can use
`http://127.0.0.1`.

## Once per RC (agent or owner, about 10 minutes, mostly build time)

1. Check out the frozen pre-tag RC commit with a clean tree.
2. Build and start the kit:

   ```sh
   npm ci
   npm run rc:device-check -- --build
   ```

   `--build` runs `npm run rc:device-check:build`: the browser package, the rich Wasm runtime
   (a release `cargo` build), the editor packages and the page. Later starts can skip `--build`.
3. The script prints the build commit and two kinds of address:

   ```text
   This computer:      http://127.0.0.1:4191/
   Phones and others:  https://192.168.1.20:4192/
   ```

   It warns if the build is not from the checked-out commit. Keep it running until every device is
   done. Use `--port` and `--local-port` to change the ports, or `--cert`/`--key` to use your own
   certificate (for example one from `mkcert`, which avoids the warning on devices that trust it).
   The script refuses ports on the browsers' blocked-port list: on one of those (4190, the old
   default, is one) iOS Safari shows only a blank page.
4. Put the phones and the Windows machine on the same Wi-Fi as this computer. On macOS, allow
   incoming connections for `node` if the firewall asks.

## On each device

Common steps on every device (1 to 2 minutes):

1. Open the address. On a phone or the Windows machine, use the `https://` address. Accept the
   certificate warning for this address only:
   - **iOS Safari:** Show Details, then "visit this website", then Visit Website.
   - **Android Chrome, Edge or Chrome on Windows:** Advanced, then "Proceed to 192.168.… (unsafe)".
2. Check that the build line under the title shows the RC commit and no warning.
3. Pick the device profile (the page guesses it). Type the exact model, OS version and browser, for
   example "iPhone 15, iOS 26.2, Safari". Press **Start**.
4. For each step, do what it says and compare with **Expected**. Press **Pass** or **Fail**. Add a
   note for anything odd, and for every Fail. **Note** records an observation that needs triage, and
   **Skip** records a step this device cannot do; both need a note. **Restart this step** reloads
   the seed document. **Back** returns to the previous step. If the page reloads, **Resume the saved
   run** continues where you were.
5. At the end, press **Send to the check computer**. The page shows the saved file name. If sending
   fails, use **Download JSON** or **Copy JSON** and put the file in
   `target/rc-device-check/results/` on the check computer.

The "Select the image for me" and "Place the gap cursor for me" buttons set the selection and focus
the editor. Use them only if a tap does not select the image or place the gap. The record notes
that you used them.

### iPhone or iPad: Safari (about 20 minutes)

Before you start, add the Japanese (Romaji or Kana), Chinese Simplified (Pinyin) and Korean
keyboards in Settings > General > Keyboard > Keyboards, and turn on Enable Dictation. These are
system changes you can remove afterwards. Keep Auto-Correction and Predictive on.

Steps, in order: tap to place the caret; long-press and drag the selection handles; type with
autocorrect and predictive text; dictate a sentence; Japanese, Chinese and Korean IME composition;
on-screen keyboard replaces the selected image; one Undo restores the image; typing at the gap
between the image and the line; paste; Bold from the toolbar; Undo and Redo; long-press block drag;
one Undo reverses the move; pinch zoom and scroll; the keyboard does not cover the caret.

The block drag handle appears at the side of the block that holds the caret or that you touch. Long-
press the handle itself, not the text.

### iOS Simulator: Safari (about 15 minutes)

Owner decision 2026-12-24: this run replaces the physical iPhone or iPad for the two iOS checklist
items. An agent can run it.

1. Boot an iPhone simulator in Xcode's Simulator and open `http://127.0.0.1:4191/` in its Safari
   (the Simulator shares this computer's loopback, so no certificate is needed).
2. Turn on the software keyboard (I/O > Keyboard > Toggle Software Keyboard), so the soft keyboard
   steps use it rather than the Mac keyboard.
3. Pick the **iPhone or iPad** profile and label the device with the simulator, for example
   "iPhone 17 Simulator, iOS 26.2, Safari: owner decision 2026-12-24 (Simulator as proof)".
4. Run `block-drag` (a long press on the handle, held, then a drag), `block-drag-undo`,
   `image-replace`, `image-undo` and `gap-typing`, and the rest of the phone profile. The Simulator
   cannot dictate and has no system IME candidate window, so Skip those steps with a note.

### Android phone: Chrome (about 20 minutes)

Before you start, add Japanese, Chinese Pinyin and Korean in Gboard (Settings > Languages), and turn
on voice typing. Keep auto-correction and suggestions on. The steps are the same as on the iPhone.
If you have a second Android keyboard (for example Samsung Keyboard), a second run with it is useful
but not required.

### Android Emulator: Chrome (about 30 minutes)

The Android Emulator counts as proof for the two Android checklist items (owner decision
2026-12-26). An agent can run it.

1. Use an arm64 system image with the Play Store, so Chrome and Gboard are the real apps. Do not
   sign in to a Google account; pick the privacy-preserving choice on consent prompts.
2. Run `adb reverse tcp:4191 tcp:4191` and open `http://localhost:4191/` in the emulator's Chrome
   (no certificate needed).
3. Add Japanese, Chinese Pinyin and Korean in Gboard as above.
4. Pick the **Android phone** profile and label the device with the emulator, for example
   "Android Emulator arm64, Android 16, Chrome 133, Gboard 15.1: owner decision 2026-12-26
   (emulator as proof)".
5. Run the whole phone profile. The emulator has no audio input, so Skip dictation with a note.
   Pinch zoom needs real two-finger input: the emulator console's multitouch events work, but they
   can leave Gboard in stylus handwriting mode; a reboot of the emulator restores the normal
   keyboard, and the run resumes from where it was saved.

Delete the AVD and the system image afterwards if they were installed only for this check.

### Mac: dictation (about 8 minutes)

Use Safari; Chrome is also accepted. Turn on Dictation in System Settings > Keyboard. Open
`http://127.0.0.1:4191/` on the check computer, or the `https://` address on another Mac, and pick
**Mac: dictation**.

Steps: dictate a sentence; dictation replaces the selected image; one Undo restores the image;
dictation at the gap; paste; Bold from the toolbar; Undo and Redo. To dictate, press the dictation
key (or Fn twice), say the word, then press it again or Escape to stop.

The native Safari clipboard and autosave trials are a separate RC step with their own script. See
[manual clipboard qualification](MANUAL_CLIPBOARD_QUALIFICATION.md) (about 15 minutes).

### Windows: IME (about 10 minutes)

This needs a Windows 11 PC or VM on the same network, with Microsoft Japanese IME and Microsoft
Pinyin added in Settings > Time & language > Language & region. Use Edge or Chrome, open the
`https://` address, and pick **Windows: IME**.

Steps: Japanese, Chinese and Korean IME composition; an IME commit replaces the selected image; one
Undo restores the image; an IME commit at the gap; Undo and Redo. The release checklist needs
Japanese or Chinese for the image and gap steps; Korean is optional, so Skip it with a note if the
Korean IME is not installed.

**Waived for V1 (owner decision 2026-12-23).** V1 relies on the automated composition-event tests
in Chromium, Firefox and WebKit; Windows IME composition on real hardware is documented as
unverified. The record marks this item "waived" with that reason unless a Windows result is
submitted, in which case it records that result (a failure is still triaged). Running this profile is
optional.

## Record the results (about 2 minutes)

On the check computer, after every device has sent its result:

```sh
npm run rc:device-check:record -- target/rc-device-check/results
# with an owner waiver for another item (the Windows IME item is already waived):
npm run rc:device-check:record -- target/rc-device-check/results \
  --waive os-input-android-keyboard="Owner decision YYYY-MM-DD: reason"
```

The script validates each result. It re-runs the editor checks on the recorded state, then writes
`docs/archive/qualification/<date>-rc-device-check.json`. The date is that of the latest result, or
pass `--date`. It will not replace an existing record unless you pass `--force`. The record has:

- `verdict`: `passed` only if every checklist item passed or was waived, and all results come from
  one clean build. `failed` if any checklist step failed. Otherwise `open`.
- `checklist`: each RC item, with the devices that passed or failed it, or the waiver.
- `issues`: every failure, note, editor error, page error, and step where the tester's outcome and
  the editor check disagree. Also mixed or dirty builds.
- `devices`: per device, the user agent, the build, the counts and every step. Each step has its
  outcome, note, recomputed editor check, the document SHA-256, the selection, the Undo/Redo depths
  and an input-event summary. Failed, noted and disagreeing steps keep the whole document.

Record the results against the frozen pre-tag RC commit. Add the record, and its citation in the
`final-rc` row of `docs/v1-readiness.json` with that commit, to the open ledger PR. That PR merges
only after the tag is pushed from the frozen commit (owner decision 2026-12-24), so nothing merges
between the freeze and the tag. Triage every issue before the RC is tagged.

## Time

| Who | What | Minutes |
|---|---|---|
| Agent or owner | Build and start the kit at the RC commit | 10 (mostly the Wasm build) |
| Agent or owner | iPhone or iPad, or the iOS Simulator (owner decision 2026-12-24) | 20 on a device plus 5 to add keyboards the first time; about 15 in the Simulator |
| Agent or owner | Android phone, or the Android Emulator (owner decision 2026-12-26) | 20 on a phone plus 5 to add keyboards the first time; about 30 in the emulator |
| Owner | Mac dictation (optional; waived for V1) | 8, if wanted |
| Owner | Windows IME (optional; waived for V1) | 10, if a Windows machine is available |
| Owner | Native Safari trials (separate script) | 15 |
| Agent or owner | Record and add to the open ledger PR | 5 |

About 57 minutes in all without the optional dictation and Windows checks. With the iOS Simulator,
the Android Emulator and the automated Safari trials run by an agent, no owner time is needed.

## What emulation does and does not show

`npm run test:rc-device-check` (`tests/rc-device-check/`, after `npm run rc:device-check:build`)
runs the same page in Playwright with iPhone 15 (WebKit) and Pixel 7 (Chromium) device emulation. It checks that the page and editor start, that every step can be recorded, and
that the result passes the record script's validation. It uses synthetic input, like the rest of the
automated suites. It is **not** a substitute for real devices. Emulation has no real soft keyboard,
autocorrect, dictation, IME candidate window, system selection handles, long-press callout or
visual-viewport resize. Those are exactly what this checklist is for. The iOS Simulator and the
Android Emulator are different: they run the real browser, soft keyboard and IMEs on a full OS
image, which is why they are accepted as proof (owner decisions 2026-12-24 and 2026-12-26).
