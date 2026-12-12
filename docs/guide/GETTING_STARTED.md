# Getting started: your first Film

You make films, visual pieces and music videos on your own DGX Spark, from an idea to an exported cut. Every still and clip
is a **Run** with a **receipt** recording what made it. Nothing is generated until you press a button that says so:
**Run**, **Draft**, **Draw**, or a render button that names its GPU work.

The in-app guide (**Tools → Guide**, `/docs`) covers every screen. This page takes you through a first Film.

## 1. Open the Studio

Open `http://127.0.0.1:3000` on the DGX's own desktop, or `http://127.0.0.1:3001` through your SSH tunnel from another
computer ([INSTALL.md §6](../INSTALL.md#6-first-start-and-verification)).
A fresh install opens on **Your studio** with "Nothing here yet". Check **Tools → System** first: it says whether the
machine is ready, which services run, and why a stopped one is stopped.

## 2. Start a piece

Press **Start a piece** (or **New project**).
- Choose **Film**. A **Music video** needs a song: yours, or one from the radio shelf.
- Say what it is about, if you like. It is saved as your brief, exactly as written.
- Press **Start with the Director →**. The piece opens and nothing is generated yet.

Or choose **Every control by hand** for the whole form: cast, frame, length, grade and look.

## 3. The seven stages

A project moves through **Brief → Look → References → Board → Still → Motion → Edit**, then export. The reel at the
top shows them (keys 1–7). A stage lit as *next* or *done* is the Director's suggestion, never a gate.

The switch at the top chooses how you work:
- **Director:** it walks the piece with you, step by step, beside the stage.
- **Advanced:** every shot and hand control, with the activity log, the render queue and the shot inspector.

| Stage | What you do | What the Director does |
| --- | --- | --- |
| **Brief** | Write the story with the Director, or paste a treatment. Adopt it, then confirm its reading. | Breaks the story into scenes, spoken lines and timing. |
| **Look** | Compare three whole looks side by side and choose one. Nothing is chosen for you. | Writes the three looks, and a style lock once you choose. |
| **References** | Accept the cast, places and props, and pick their pictures. Confirm each person's headshot as their identity. | Proposes them. Pictures are drawn only when you press Draw. |
| **Board** | Approve the board, then **Build** the shots. Build renders nothing. | Writes the plan and the shots. |
| **Still** | Review the exact images and words, accept the still direction, then draw. | Shows the next shot's pictures and the words it draws from. |
| **Motion** | Choose the motion method and length, check the words, render, then **✓ Approve** a take. | Proposes the motion words. |
| **Edit** | Arrange the cut, trim, add holds and dissolves, mix the sound. | Can propose a reorder, which you confirm. |

**Generate all stills** and **Animate all** queue the whole film. Each still needs an accepted direction first. Heavy
work runs one job at a time through the GPU worker; the queue shows what waits.

## 4. Export

Edit → **Export** assembles the cut with the song, ambience and voiceover into a file on your machine. You record the
verdict on the master.

## 5. What to expect

- **The Director proposes and you decide.** Anything that writes is shown to you first. It never accepts, approves or
  trains on its own. The **Director Brain** (`/director`) shows what each turn read and did.
- **Quality varies by shot.** Video models follow a direction more reliably than an exact amount. Read the motion
  words before rendering, and keep several takes.
- **This release runs on the NVIDIA DGX Spark only** ([HARDWARE.md](HARDWARE.md)). Some features are scoped to it by
  host policy and say so in their names: slow motion, the bridge to the next shot, cut to the song, a shot speaking a
  line, the Creative Lab clip effects, and training (which also needs its optional install step).
  See [CAPABILITIES.md](CAPABILITIES.md).

## Next

- [CAPABILITIES.md](CAPABILITIES.md): what is available, experimental, optional and unavailable.
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md): when something does not work.
- [Discussions](https://github.com/Nimdy/zerobandwidth-studio/discussions): share what you made (Showcase) or ask (Questions and Support).
