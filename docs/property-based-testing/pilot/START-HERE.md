# TTGO property pilot · Facilitator start

Extract the complete kit before opening files. Allow 40 minutes for the session after setup. Pair a QA reviewer unfamiliar with these examples with one engineer. The engineer can facilitate. A solo run is practice.

1. Open [WALKTHROUGH.html](WALKTHROUGH.html) in a desktop browser. Choose the route at the top. Prepare the cases and pass the step 00 checks before inviting QA.
2. Give QA **only [QA-exercise.html](QA-exercise.html)**. It works offline on its own. Keep this guide and the code out of sight for five minutes. The embedded report omits the explanatory lessons and regression comparison. The three scored questions cover event credit. Discuss integer storage separately after collecting answers.
3. Score the saved text using the key in step 01. Inspect both rules, verify the bindings, review the synthetic code, run the lab and examine the goal-only edit and restore. Use the route-specific instructions in steps 02–05.
4. Export the session record from step 06 before closing or reloading. Save it alongside the answers. Name who decides, who approves each property and who will measure real CI costs. No form submits data automatically.

## Optional evidence session after scoring

Open [step 07](WALKTHROUGH.html#evidence) after exporting the original session notes. It requires a current TTGO checkout and a fresh local instance with both property switches enabled. The extracted kit alone supports steps 00–06. For step 07 run `node docs/property-based-testing/pilot/start.mjs evidence` from the current checkout. Use http://127.0.0.1:15417 and the local private sign-in file at `.dev/property-review/login.json`. Stop with `node docs/property-based-testing/pilot/start.mjs stop-evidence`. The server keeps the practice database between sessions. Create a new folder with fresh cases for each independent trial. Do not use the prepared authoring-only database for the upload exercise. Keep the original A result IDs. Run the misleading sample before B and review each saved input separately. Give QA [the live tasks](EVIDENCE-TASKS.md) for a separate unaided practice session without the facilitator guide. Shared activation remains pending.

## Which route?

- **Offline** is selected by default. Run commands inside the extracted directory containing this file. No server or sign-in is required. Recorded lookups cannot verify the state of a live database.
- **Live · prepared Mac** uses the existing TTGO checkout and its local pilot database. Use the copy in that checkout. Run commands at its repository root. Keep the private sign-in file and all of `.dev/` on that machine.
- **Live · another Phase 1 checkout** requires a checkout containing the property editor, Go with CGO, a C compiler and the application dependencies. Extract the pilot folder under `docs/property-based-testing/`. Follow step 00 to launch, create both starters and save a baseline file for the new UUIDs. Do not reuse the prepared database's IDs.

On either live route, run `node docs/property-based-testing/pilot/start.mjs prepare` once before QA arrives. This archives the previous handoff without changing the baseline. Confirm the handoff path is clear before exporting a new file in step 03. Then pass the binding filename explicitly. Compare the printed path and UUIDs with the two intended cases. Stop if they differ. If interrupted during the edit, follow step 05 recovery before the next session. Stop the dedicated launcher from the repository root with `node docs/property-based-testing/pilot/start.mjs stop` when the pilot owner finishes. Wait for “Pilot stopped” or “Pilot is not running” before restarting. The database persists.

In step 03, select **Event credit** first and **Integer round trip** second. In **Property bindings**, review the order, then choose **Download bindings**. If the file order differs, check the selection first. The verifier requires Event credit, then Integer round trip. Keep the original file through the edit and restore. Move the new `property-bindings.json` to `.dev/property-pilot/pilot-bindings.json` and run the walkthrough command. If the batch action is unavailable, use the two individual copies and the walkthrough form. The browser comparison alone does not verify the starter code.

In step 05, compare both properties with the same `.dev/property-pilot/pilot-bindings.json` before and after restoration. On macOS, Command+Shift+Period reveals hidden folders in the file chooser. Choose **Clear file** and reselect if the file cannot be read. Stop if the goal key order differs. The verifier requires both the original starter order and the original goal order.

Keep minutes 29–34 for restoration. After a mistyped minimum, restore the original snapshot only when the edit is confirmed as yours, then verify with the step 00 baseline command. Reserve `--restored` for a completed edit to 5. Assign manifest review and CI measurement as follow-ups.

## Offline engineering rehearsal

Use Node 26.10 and npm 11.19 as tested. Installation requires the registry or a populated npm cache. Run from this directory and stop on failure.

```sh
npm ci --prefix lab --ignore-scripts --no-audit --no-fund
node --test verify.test.mjs
node verify.mjs --offline
npm test --prefix lab && node verify.mjs --offline
node verify.mjs --offline --changed
node verify.mjs --offline --restored
```

Expect nine verifier tests to pass. Offline and live output differ in their mode and source filename. Compare the remaining lines for the same stage. The outer test harness checks 26 expected outcomes, including deliberately failing child suites. The verifier checks the manifest identities, exact starter definitions, original bindings, replays and fresh trials. It uses the original goal minima of 1 throughout. The edit demonstrates version history. No check enforces the revised minimum of 5. QA and engineering must still confirm that the code matches each rule.

[Original bindings](record/bindings.json) · [Definitions](record/resolved.json) · [Lab report](lab/report.html) · [Goal change](record/goal-change.json) · [Restore](record/after-restore.json) · [Pinned identities](record/identities.json)
