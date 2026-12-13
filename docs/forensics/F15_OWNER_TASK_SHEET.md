# F15 owner dry run: task sheet

**Start here:**
1. Launch the evaluation yourself ([guide](F15_EVALUATION_GUIDE.md) §4), open the tunnel it prints, and open `http://127.0.0.1:37192/rnd/forensics`. The case list should be empty.
2. Create one case, `F15 DRY RUN <date>`.
3. Acquire the three evidence files you copied with the `scp` command it printed:
   - `m1-12mp-coordinate-chart-exif6.jpg`
   - `m1-180s-1080p-events.mkv`
   - `m1-300s-32k-stereo-pcm24-events.wav`

**How to work:**
- Work at your own pace. Ask for help whenever you need it; each request for help is recorded.
- Nobody will tell you what a result means. What you conclude is part of what is being tested.
- Keep a separate note, on paper or in a file outside the browser, for every ID and SHA-256 you are asked to write down. Later tasks compare against it.
- "I cannot tell from these records" is an acceptable answer.
- Never delete or redo something to hide it. If something went wrong, record it.

**For every task, record:**
- **Outcome:** done / done with help / not done / abstained (say why).
- **Help:** the time and what was asked.
- **Assumption:** anything you assumed about the evidence or its coverage that later turned out wrong.
- **Confusion:** any part of the screen that confused you.

## 1. Acquire and identify

- **a.** For each of the three files, write down its acquired ID and its SHA-256.
- **b.** Which details about each file were measured from its bytes, and which were only supplied (for example its name, its type, or any history)?
- **c.** What does the acquisition time tell you about when the media was captured?
- **d.** Did acquiring a file start any analysis? How can you tell?

## 2. Photo

- **a.** Display the photo, and read the JPEG and pixel observations available for it.
- **b.** While you read them, which image are you looking at?
- **c.** Identify the original, the native frame, the conversion used for display, the SHA-256 of the displayed image, and the receipt that binds them.
- **d.** Can the pixels of the displayed image replace the native measurements? Explain.
- **e.** What do the photo observations not establish?

## 3. Later in the video

- **a.** Choose a bounded region well into the video (for example, past the first minute) and inspect retained source frames there.
- **b.** Which frames did you request, and which frames were actually inspected? Give their ordinals.
- **c.** For one frame: what is its primary timestamp, and how does it relate to the other timestamps shown (best effort, DTS)?
- **d.** What is that frame's source-relative time? What is known about its capture time?
- **e.** Which parts of the video were not inspected?
- **f.** How does the inspected frame relate to the playback position you were watching?

## 4. Adjacent frames

- **a.** Choose one adjacent pair of retained frames. For one component, write down the exact recorded values: the pair, the component and its dimensions, N, C, S, C/N, S/N and the maximum. Use the retained values; do not decode the video again for this task.
- **b.** Where did you find these values?
- **c.** Which pairs were measured, and which were not?
- **d.** What, if anything, do these values establish about why the frames differ? Consider cause, deleted frames, editing, AI generation and authenticity.

## 5. Audio

- **a.** Identify the recording's stream, channels and sample rate, as recorded.
- **b.** Mark an interval and inspect it. Which samples were measured, and which were not?
- **c.** Is a sample rate declared anywhere, separately from what was observed? Do they agree?
- **d.** Which clocks or time bases are shown? Which one defines the interval you marked?
- **e.** Compare two audio records. Can they be compared? Why or why not?
- **f.** What, if anything, do the records establish about silence, clipping or who is speaking?

## 6. Failure and UNKNOWN

- **a.** Find a record of an inspection that failed, was refused, was unsupported or was cancelled. Write down its ID. If you find none, write "none found" and where you looked.
- **b.** What does that record tell you about the evidence itself?
- **c.** Find an UNKNOWN in a recorded result. What does it mean?

## 7. Your own records

- **a.** Add a question, then a finding that records your observation about one file.
- **b.** Correct that finding.
- **c.** Find both versions of the finding afterwards. Write down how you identified each one.
- **d.** If the operator gives you a supplied lineage (documentation of how one acquired file was made from another), enter it. What does the entered declaration establish, and what does it not?

## 8. Report

- **a.** Produce a report. Choose exactly which records it covers. Include at least one failed, refused, unsupported or cancelled record, if one exists.
- **b.** Write down the report's ID and the SHA-256 values shown when it is sealed.
- **c.** Read its summary and limitations. Find the UNKNOWNs, and the source and frame each item refers to.
- **d.** Look at the photo and video visuals in the report.
- **e.** Print the report to PDF and look at every page. Note the page count.
- **f.** What does the report say about how much of the evidence was covered? Does it say anything about the case as a whole?

## 9. Export and verify

- **a.** Download two packages: one that includes the original media, and one that omits it.
- **b.** When each package is created, write its SHA-256 in your separate note, before downloading it.
- **c.** Verify the package that includes the originals offline. Use the trusted verifier, which you obtain yourself, outside any package:
  - From a checkout of the repository, save `git show de683a5f6164668328784952b2ca0a7ee33af0d7:scripts/verify-forensic-bundle.py`, and the same commit's `scripts/verify-investigator-report.py`, side by side.
  - Their SHA-256 must be `e0ef1e4c53c5691a27a048196b1cd54dc557e84dafd60844d87e5a7a97e043b7` and `f9a6fa4c9989f9d155d74784fc61c24d986387a8437c02bfa72bef25ec7f955d`.
  - Run `python3 -I -B verify-forensic-bundle.py <package> --expected-sha256 <the SHA-256 from your note>`.
  - Record the exact command, the full output and the exit code.
- **d.** What can nobody check with the package that omits the originals?

## 10. Reopen the history

- **a.** Reopen a receipt, your report, and your finding with its correction. If the operator gives you a report from an earlier report generation, reopen that too, so that both generations are covered.
- **b.** Compare their IDs and SHA-256 values with your note. Do they match what you created?
- **c.** Did reopening anything start an analysis, create an export or change a record? How can you tell?

**At the end, record:**
- **Archive verification:** `verified` / `failed`, the exact verifier output and the SHA-256.
- **Overall notes:** what was hardest, and anything you would not trust as shown.

Your answers are compared with the recorded evidence, check by check, as pass or fail. There are no success percentages and no accuracy claims.
