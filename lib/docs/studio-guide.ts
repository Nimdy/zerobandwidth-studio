/**
 * THE STUDIO GUIDE (owner, 2026-11-22: "we are missing a documentation page"). What /docs says, as data: each section
 * with its id (the page's anchor), its title, icon, a short intro and its entries. The page renders this and nothing
 * else, so a claim lives here once.
 *
 * Every claim was read from the source on 2026-11-22 (reviewed 2026-12-02: the Riemann Lab entry added, and the queue
 * entry no longer says planning passes run on the CPU), and the parts that can drift are tied to their owners rather
 * than copied: a stage's name is ARTIST_STAGES', a Lab tool's is LAB_TABS', and every key the guide lists names its
 * row in the one shortcut table and says which key it claims. tests/studio-guide-honesty.test.mjs holds those ties:
 * every in-app link resolves to a page, every stage and Lab tool is covered, and every key is the table's.
 *
 * Button names in `buttons` are the UI's own labels, character for character. A label the UI builds from a value
 * ("Choose {X}") is written with one real value.
 */
import { ARTIST_STAGES, type ArtistStage } from "@/lib/projects/artist-workspace-stage";
import type { ShortcutAction, ShortcutGroup } from "@/lib/projects/workspace-shortcuts";
import { labTab, labTabHref, type LabTabId } from "@/lib/lab/lab-tabs";

/** The icons a section may wear: names from components/ui/icon (the component checks them against IconName). */
export type GuideIcon = "home" | "film" | "clapperboard" | "edit" | "layers" | "music" | "grid" | "award" | "list" | "activity" | "command";

/** An in-app link. `/docs/api` is the API reference, built beside this page. */
export interface GuideLink {
  readonly href: string;
  readonly label: string;
}

/** One key the guide claims: the table's action and the key the guide prints for it. */
export interface GuideKey {
  readonly action: ShortcutAction;
  readonly keys: string;
}

export interface GuideEntry {
  /** The entry's anchor on /docs. Unique across the guide. */
  readonly id: string;
  readonly title: string;
  /** One or two short paragraphs. */
  readonly body: readonly string[];
  /** An ordered procedure, when the entry is one. */
  readonly steps?: readonly string[];
  /** The UI's own button labels, exactly as they read. */
  readonly buttons?: readonly string[];
  /** What the AI Director does here. */
  readonly director?: string;
  /** What you accept or approve before moving on. */
  readonly approve?: string;
  /** How a Film project differs here. */
  readonly film?: string;
  /** The workspace stage this entry is about. */
  readonly stage?: ArtistStage;
  /** The R&D Lab tool this entry is about. */
  readonly labTab?: LabTabId;
  /** Keys this entry claims, each a row of lib/projects/workspace-shortcuts.ts. */
  readonly keys?: readonly GuideKey[];
  /** Whole groups of the shortcut table, rendered from the table itself. */
  readonly keyGroups?: readonly ShortcutGroup[];
  /** Runs only on the DGX Spark. */
  readonly spark?: boolean;
  readonly links?: readonly GuideLink[];
}

export interface GuideSection {
  readonly id: string;
  readonly title: string;
  readonly icon: GuideIcon;
  readonly intro: string;
  readonly entries: readonly GuideEntry[];
  readonly links?: readonly GuideLink[];
}

/** The API reference's address (app/docs/api, built beside this guide). */
export const GUIDE_API_HREF = "/docs/api";

/** A stage's name as the workspace's reel prints it. */
export function stageLabel(stage: ArtistStage): string {
  return ARTIST_STAGES.find((label) => label.toLowerCase() === stage) ?? stage;
}

/** A Lab tool's entry: its name and address from the Lab's own registry. */
function labEntry(id: LabTabId, entry: Omit<GuideEntry, "id" | "title" | "labTab" | "links">): GuideEntry {
  const tab = labTab(id);
  return { id: `lab-${id}`, title: tab.label, labTab: id, links: [{ href: labTabHref(id), label: `Open ${tab.label}` }], ...entry };
}

/** A stage's entry: its name from the reel. */
function stageEntry(stage: ArtistStage, entry: Omit<GuideEntry, "id" | "title" | "stage">): GuideEntry {
  return { id: `stage-${stage}`, title: stageLabel(stage), stage, ...entry };
}

export const STUDIO_GUIDE: readonly GuideSection[] = Object.freeze([
  {
    id: "studio",
    title: "What the studio is",
    icon: "home",
    intro: "ZeroBandwidth Studio is a local producer workspace. You make films, visual pieces and music videos on your own GPU, from an idea to an exported cut. Each still and clip is a Run, with a receipt that records what made it.",
    entries: [
      {
        id: "your-studio",
        title: "Your studio",
        body: [
          "Projects is the home page. The piece you worked on last waits under Continue where you left off. Your other projects sit under it, with a search and a sort.",
          "The counts at the top are your own work: projects, stills, clips and final cuts.",
        ],
        buttons: ["+ New project"],
        links: [{ href: "/projects", label: "Open Projects" }],
      },
      {
        id: "start-a-piece",
        title: "Start a piece",
        body: [
          "New project opens Start a piece. Start with the Director asks three things and opens the piece. Every control by hand shows the whole form: who is in it, the frame, the length, the grade and the look.",
        ],
        steps: [
          "Choose what you are making: Film, Visual piece or Music video. A music video needs a song: yours, or one from the radio shelf.",
          "Give it a name.",
          "Say what it is about, if you like. It is saved as your brief, exactly as written.",
          "Press Start with the Director →. The piece opens. Nothing is generated until you press Run or Draft.",
        ],
        buttons: ["Start with the Director", "Every control by hand", "Start with the Director →", "Create the piece"],
        links: [{ href: "/projects/new", label: "Start a piece" }],
      },
    ],
  },
  {
    id: "project-flow",
    title: "The project flow",
    icon: "film",
    intro: "A project moves through seven stages, then export. The reel at the top of a project shows them. Press a stage to open it, or press 1 to 7. A stage lit as next or done is the Director's suggestion, never a gate: you can open any stage at any time.",
    entries: [
      {
        id: "director-or-advanced",
        title: "Director or Advanced",
        body: [
          "The switch at the top of a project chooses how you work. Director: the Director walks the piece with you, step by step, beside the stage. Advanced: every shot and every hand control, with the activity log, the render queue and the shot inspector in a rail at the left. The Director stays available in Edit.",
          "Add shot adds a shot by hand. Project settings holds the default size, which a shot uses unless it has its own. ? lists every key.",
        ],
        buttons: ["Director", "Advanced", "Add shot", "Project settings", "Editor mode", "?"],
        keys: [
          { action: "stage-brief", keys: "1" },
          { action: "stage-edit", keys: "7" },
          { action: "director", keys: "\\" },
          { action: "help", keys: "?" },
        ],
      },
      stageEntry("brief", {
        body: [
          "Say what the piece is. Write the brief or paste a whole treatment, then set the length and the sound: a song or music, and a voiceover, both optional.",
        ],
        buttons: ["Write the brief", "Save brief", "Paste a treatment", "Save treatment", "Save length"],
        director: "It drafts the setup and reads your brief on the CPU brain. Its song notes are a planning pass you Run and Accept.",
        approve: "Use this on a drafted setup, and Accept on the song notes.",
        film: "You write the story with the Director in its conversation. Adopt story and start Film Notes adopts it. The Director then breaks it into scenes, spoken lines and timing; Yes, show me three looks · draws up to 12 pictures accepts that reading.",
      }),
      stageEntry("look", {
        body: [
          "Choose how the piece looks. The Director writes three whole looks. You compare them side by side and choose one. Nothing is chosen for you.",
        ],
        buttons: ["Pitch me three looks", "Draw all three looks · GPU", "Choose A", "Start the project look", "Save board style"],
        director: "It writes the three looks on the CPU brain, and a style lock once you choose. Drawing a look's frames is GPU work and starts only from its own button.",
        approve: "Choose one look, then Accept its style lock.",
        film: "The Look screen shows the film's own places and people under Your world, then the three looks as posters. Choose opens once the Director has finished and checked all three. The style is settled with the look you choose.",
      }),
      stageEntry("references", {
        body: [
          "Who is in the piece and where it happens. The Director writes each person and place for your look. You read it, accept it and pick the pictures.",
        ],
        buttons: ["Propose the cast and places", "Draw three · GPU", "Use this one", "Make the next view · GPU", "Confirm the Headshot as the identity"],
        director: "It proposes the cast, places and props on the CPU brain. Candidate pictures are drawn on the GPU only when you press Draw.",
        approve: "Pick a candidate with Use this one, and confirm the Headshot as the identity.",
        film: "References makes five things, in order: the cast, the places, the props, a locations plan, then the pictures. Only the pictures use the GPU. The Director asks about each one and your Yes takes you to the next; a person is picked with Pick this one and then made official.",
      }),
      stageEntry("board", {
        body: [
          "Every shot in order and timed. Approving the board and building its shots are your presses. Build writes the shots; it renders nothing.",
        ],
        buttons: ["Open the board", "Sketch the board", "Approve this board", "Build the shots"],
        director: "It writes the plan and the shots on the CPU brain, and can revise the panels. Sketching the board is GPU work and optional: your stills are made on Still.",
        approve: "Approve this board, then Build the shots.",
        film: "The board is the film's timeline. Its scenes and shots appear once you accept the timing. The card then offers Approve the board · no GPU, and Build with the shot count. A sketch, where you draw one, is the plan drawn over the place's picture; each still is drafted from the place's picture, not the sketch, and keeps that picture's framing, so where the plan stands the cast, which way they face and how much of them shows are not guaranteed.",
      }),
      stageEntry("still", {
        body: [
          "Make each shot's opening still. It is the first frame of the clip. You see the exact images and words before anything is drawn.",
        ],
        steps: [
          "What guides it: the composition source and who is in the shot.",
          "The exact instruction: Draft instruction from these choices, or keep your own words.",
          "Review the inputs: Preview exact inputs and instruction, then Accept this still direction. Accepting saves the direction; it renders nothing.",
          "Render: Render accepted still.",
        ],
        buttons: ["Draft instruction from these choices", "Preview exact inputs and instruction", "Accept this still direction", "Render accepted still", "Generate all stills", "Use this still"],
        director: "In its conversation it can propose an exact still instruction for a shot; saving it draws nothing. In a Film it leads Still: it shows the next shot's pictures and the words it draws from. Use these words and draw it · 1 still on the GPU accepts them and draws in one press. Change the words myself lets you edit them first.",
        approve: "An accepted still direction for each shot. Generate all stills queues only shots whose direction is accepted.",
      }),
      stageEntry("motion", {
        body: [
          "Turn each still into a clip. Choose the motion method and the length, check the exact words the clip moves from, and render. Watch the take, then approve it or animate again.",
          "Slow motion, Bridge to the next shot, Cinemagraph and Cut to the song are offered only on the DGX Spark, and say so in their names. So are a shot's Line and the Creative Lab · clip effects.",
        ],
        buttons: ["Animate", "▶ Start render", "■ Stop render", "✓ Approve", "Keep", "Reshoot", "Use this exact prompt", "Animate all"],
        director: "In its conversation it can propose a motion instruction; Save motion instruction saves it and renders nothing. In a Film it shows the still and the exact words the clip binds, and Use these words and render it · 1 clip on the GPU renders it.",
        approve: "Saved motion words, then a take you approve with ✓ Approve. Keep and Reshoot are your review notes on a take; they do not approve it.",
      }),
      stageEntry("edit", {
        body: [
          "Cut the film. With the Director, once every shot has a clip, Make my cut lays them out and the film plays big over its shots in order: press a shot to play from it; beside the player, Fix shot N offers a New take, Make this shot longer and that shot's takes, each a new take the bar above offers to put in the cut; Open in Editor mode trims, moves, titles and mixes the same cut; then Export my film. In Advanced, Start the cut from the plan lays them out and Start empty sequence starts from nothing. Then trim, reorder, add titles and sound, and export.",
          "Until a cut exists, the shots in board order are the film's cut, with their own play-through and Export final video.",
        ],
        buttons: ["Make my cut", "New take of Shot N · GPU", "Change its words on Motion", "Open in Editor mode", "Export my film", "Start the cut from the plan", "Start empty sequence", "Approve all displayed takes", "Sources", "Inspector", "Titles ▸", "Mixer ▸", "Export ▸"],
        director: "It docks at the edge of the cut, folded until you open it. It reviews the cut with you; a change it proposes applies only when you accept it.",
        approve: "Approve all displayed takes approves every shown clip that is not yet approved.",
      }),
      {
        id: "export",
        title: "Export",
        body: [
          "Export ▸ on the cut opens Export the cut. Each row writes its own file, on the CPU, one export at a time. Previews, interchange files and archives are listed under Written.",
        ],
        steps: [
          "Preview: Write the preview.",
          "Master: Export the master.",
          "Interchange: Write the interchange. It writes .otio, FCPXML, FCP7 XML and a CMX3600 EDL, with the takes the cut plays.",
          "Aspect: choose 16:9, 9:16 or 1:1, then make that version.",
          "Project archive: Write the archive.",
        ],
        buttons: ["Export ▸", "Write the preview", "Export the master", "Write the interchange", "Write the archive", "Export final video"],
      },
    ],
  },
  {
    id: "film",
    title: "Film projects and the Director",
    icon: "clapperboard",
    intro: "A Film or a Visual piece with no song takes the Film path. In Director mode it gets its own cards: one next step at a time, with its cost on the button.",
    entries: [
      {
        id: "film-steps",
        title: "The seven steps",
        body: [
          "The Director counts the same seven stages as Story, Look, Cast and places, Shot list, Stills, Motion and Edit. Each planning stage's header uses these names.",
        ],
      },
      {
        id: "planning-passes",
        title: "The Director's planning",
        body: [
          "The Director plans in passes on the CPU brain: the story breakdown, three looks, the visual style, the cast, places, props, the locations plan, the scene timing, the blocking and the shot list. Each pass is a draft. Nothing is decided until you accept it.",
          "Planning passes run on their own CPU queue and never hold the GPU.",
        ],
        buttons: ["Run", "Accept", "Lock", "Yes, continue", "Change something"],
      },
      {
        id: "next-step",
        title: "Your next step",
        body: [
          "On each stage one card names the next thing to do. Its button says what it costs: no GPU, or how many stills or clips go to the GPU.",
        ],
        buttons: ["Approve the board · no GPU", "Use these words and draw it · 1 still on the GPU"],
      },
      {
        id: "director-sidebar",
        title: "The Director beside the stage",
        body: [
          "Talk to the Director in its conversation. Steps lists every step and where you are. Expand gives it the whole screen. Hide folds it; \\ shows it again.",
        ],
        buttons: ["Steps", "Expand", "Hide", "Send"],
      },
      {
        id: "director-limits",
        title: "What the Director never does",
        body: [
          "It never starts GPU work from typed words. Every still, clip and drawing starts from a labelled button you press. It drafts; you accept.",
        ],
      },
    ],
  },
  {
    id: "editor-mode",
    title: "Editor mode",
    icon: "edit",
    intro: "Editor mode puts the whole film full screen over the stage: the cut, its tracks and each shot's takes. Open it from Still, Motion or Edit with Editor mode or E.",
    entries: [
      {
        id: "editor-open-close",
        title: "Open and close",
        body: [
          "Editor mode opens from Still, Motion and Edit. On the planning stages the button is shown but disabled, and says why. Dock or Esc closes it and returns you to the same stage, shot and playhead.",
        ],
        buttons: ["Editor mode", "Dock"],
      },
      {
        id: "whole-film-lens",
        title: "Whole film | Lens",
        body: [
          "Whole film shows the film's outline, the monitor, the shot inspector and the timeline, as a Strip of shots or as Tracks.",
          "Lens shows the chosen shot up close: its sketch and words at Board, its takes in Compare at Still and Motion, and the cut's own editor at Edit.",
        ],
        buttons: ["Whole film", "Lens", "Strip", "Tracks"],
      },
      {
        id: "stage-chips",
        title: "The stage chips",
        body: [
          "The header's chips are Board, Still, Motion and Edit, with their keys. Board, Still and Motion open that lens for the chosen shot. Edit goes back to the whole film and its cut.",
          "While Editor mode is open, 4 to 7 choose the lens, not the stage.",
        ],
        keys: [
          { action: "lens-board", keys: "4" },
          { action: "lens-still", keys: "5" },
          { action: "lens-motion", keys: "6" },
          { action: "lens-edit", keys: "7" },
        ],
      },
      {
        id: "compare",
        title: "Compare",
        body: [
          "Compare plays a shot's takes against each other: Two-up, Wipe or Onion. Pick a take for the shot, or use it in the cut. New take… opens the shot's new-take popover with its cost; its own button is the press.",
        ],
        buttons: ["Two-up", "Wipe", "Onion", "New take…"],
        keys: [
          { action: "take-previous", keys: "[" },
          { action: "take-next", keys: "]" },
          { action: "compare", keys: "C" },
          { action: "new-take", keys: "G" },
          { action: "match-frame", keys: "F" },
        ],
      },
      {
        id: "sources-inspector",
        title: "Sources and the Inspector",
        body: [
          "Both open from the cut's own toolbar: on the Edit stage, and in Editor mode's Edit lens.",
          "Sources holds the shots' other takes and the project's audio. Set Source In and Out, then insert or overwrite at the playhead.",
          "The Inspector shows what is selected. With nothing selected it reads Your cut. With a clip selected it holds its take, speed, the join into it (Cut, Dissolve or Dip to black), trim, fades and volume.",
        ],
        buttons: ["Sources", "Inspector", "Insert at playhead", "Use in the cut"],
        keys: [
          { action: "insert", keys: "," },
          { action: "overwrite", keys: "." },
        ],
      },
      {
        id: "editor-export",
        title: "Export from Editor mode",
        body: [
          "Export in the header opens the same Export the cut as Export ▸ on Edit. With no cut yet it says Nothing to export yet. Start the cut ▾ starts one, from the plan or empty, once there are clips.",
        ],
        buttons: ["Start the cut ▾", "Export"],
      },
      {
        id: "editor-keys",
        title: "The keys",
        body: [
          "No key acts while you are typing. No key starts GPU work: at most it opens something whose button is the press.",
        ],
        keys: [
          { action: "editor-open", keys: "E" },
          { action: "escape", keys: "Esc" },
          { action: "play", keys: "Space" },
          { action: "shuttle-back", keys: "J" },
          { action: "shuttle-stop", keys: "K" },
          { action: "shuttle-forward", keys: "L" },
          { action: "mark-in", keys: "I" },
          { action: "mark-out", keys: "O" },
          { action: "split", keys: "⌘K" },
          { action: "undo", keys: "⌘Z" },
        ],
      },
      {
        id: "cut-keys",
        title: "Every key in the cut",
        body: [
          "The cut answers these on the Edit stage and in Editor mode. Press ? in a project for the same list.",
        ],
        keyGroups: ["Playback", "Marks", "Tools", "Edits", "View"],
      },
    ],
  },
  {
    id: "canvas",
    title: "Canvas",
    icon: "layers",
    intro: "Canvas holds what your films reuse: characters, items and locations. Make them once; any project can call on them.",
    links: [{ href: "/canvas", label: "Open Canvas" }],
    entries: [
      {
        id: "canvas-characters",
        title: "Characters",
        body: [
          "Start from a picture of someone, or describe them and a face is drawn. A character is cast only after one Front Headshot is confirmed as its identity source; that also opens poses, voice, looks and scene use.",
          "Then complete the reference pack: Front headshot, Full body, Side and Back. Easy walks you through it; Advanced shows every control. A character's voice lives on its own card.",
        ],
        buttons: ["New character", "Create & generate headshot", "Easy", "Advanced", "Use as identity source"],
        links: [{ href: "/canvas?tab=characters", label: "Open Characters" }],
      },
      {
        id: "canvas-items",
        title: "Items",
        body: [
          "Props, wardrobe, style and motif cards, each with every render it has had. A shelf to name them from in a shot's words.",
        ],
        buttons: ["+ Add item", "Use this render", "↑ Upload an image"],
        links: [{ href: "/canvas?tab=items", label: "Open Items" }],
      },
      {
        id: "canvas-locations",
        title: "Locations",
        body: [
          "Worlds and the places inside them. A place carries its world's look. Each has an establishing image, and views from other angles you can mark as in the film.",
        ],
        buttons: ["＋ New location", "Generate establishing image", "＋ Add a place", "＋ Try another angle"],
        links: [{ href: "/canvas?tab=locations", label: "Open Locations" }],
      },
    ],
  },
  {
    id: "signal",
    title: "Signal and the radio",
    icon: "music",
    intro: "Signal is the studio's music room: local generative music, from a brief to an arrangement to a WAV, rendered on this machine from one seed.",
    links: [{ href: "/signal", label: "Open Signal" }],
    entries: [
      {
        id: "signal-lab",
        title: "Signal Lab",
        body: [
          "Write a vibe brief, choose the genre, root, mode, length and seed, and compose. Play it, open its stems, change a lane by hand, then render a WAV or export MIDI. Each track you make waits in the Track library.",
        ],
        buttons: ["⚡ Compose", "💾 Render WAV"],
      },
      {
        id: "radio",
        title: "The radio",
        body: [
          "ZB RADIO is the studio's house station, a bar along the bottom of every page. Press ZB RADIO to open the deck and its track list. The bar's buttons play, skip, shuffle and load a file of your own.",
          "The station's tracks ship with the studio for personal use inside it. A music video can use one as its song.",
        ],
        buttons: ["ZB RADIO"],
      },
    ],
  },
  {
    id: "styles",
    title: "Styles",
    icon: "grid",
    intro: "Styles is your look book. You write a style's words and judge it by its renders. A style is words, not a setting: it reaches a render only through words you use.",
    links: [{ href: "/styles", label: "Open Styles" }],
    entries: [
      {
        id: "style-studio",
        title: "Make a style",
        body: ["The studio walks a new style through five steps."],
        steps: ["Name it.", "Describe how it looks.", "Try it on a scene.", "See it: Render preview, then compare before and after.", "Keep it: Save style."],
        buttons: ["New style", "Render preview", "Copy prompt", "Save style", "Use as the library proof"],
      },
      {
        id: "style-library",
        title: "The library",
        body: [
          "Every style you keep, filtered by how it is rendered, how it is shot or what it is influenced by. Open one to edit it, render it again or animate it.",
        ],
        buttons: ["Open", "Render", "Edit"],
      },
    ],
  },
  {
    id: "rnd",
    title: "R&D: the Lab",
    icon: "award",
    intro: "The Lab is for pure experiments: your words and pictures, nothing added, every result kept with the recipe that made it. Nothing in it is a deliverable, and it owns no project. Its tools are grouped as Create, Runs, Analyze, Research and Tools.",
    links: [{ href: "/rnd", label: "Open the Lab" }],
    entries: [
      labEntry("i2v", {
        body: ["Give it an image and get a video. House is production, byte for byte; Custom opens every lever. Render one seed or several."],
        buttons: ["House", "Custom", "Render"],
      }),
      labEntry("t2v", {
        body: ["Give it words and get a video, on the vendor's own text-to-video switch of the two-stage graph. A trained adapter is used here, by typing its word."],
        buttons: ["Render"],
      }),
      labEntry("v2v", {
        body: ["Give it a video and get a video. Apply an effect is always here. Retake a stretch and Extend a clip appear where this machine offers them, which is the DGX Spark."],
        buttons: ["Apply an effect", "Retake a stretch", "Extend a clip"],
      }),
      labEntry("image", {
        body: ["Text to image, or an edit of one to three pictures."],
        buttons: ["New picture", "Render"],
      }),
      labEntry("prompt", {
        body: ["Turn a picture or a clip into words, or rewrite your own."],
        buttons: ["Rewrite my words", "Describe a picture", "Describe a clip"],
      }),
      labEntry("runs", {
        body: ["Everything the Lab ever made, with the recipe that made it. Open a take to reproduce it, try a new seed, use it as input or compare it."],
        buttons: ["Reproduce", "New seed", "Use as input"],
      }),
      labEntry("visualize", {
        body: ["Open one take up from its receipt and its own pixels, play a whole film on its song, or read the machine's own records. Every layer says where it came from, and it changes nothing."],
        buttons: ["One take", "The whole film", "The machine"],
      }),
      labEntry("compare", {
        body: ["Two to four results played together at full size: side by side, wiped or flickered. Your verdict is saved against both."],
        buttons: ["Side by side", "Wipe", "Flicker"],
      }),
      labEntry("train", {
        body: ["Teach LTX who someone is, from pictures and clips it drew of them. Training runs only on the DGX Spark, overnight. Only a labelled button starts, stops or resumes it."],
        spark: true,
      }),
      labEntry("ladders", {
        body: ["Step one setting through values, overnight: every arm at two seeds beside an unchanged control, one Run at a time. It stops by itself on a guardian refusal, a failure or a ComfyUI restart. The Word test is a ladder: Which of its words get drawn?"],
        buttons: ["New ladder", "Check the plan"],
      }),
      labEntry("words", {
        body: ["The Word check: a still's or a clip's words, with every word the studio's measured checks flag marked in place, and why. Nothing is stored or rendered."],
        buttons: ["Check the words"],
      }),
      labEntry("notebook", {
        body: ["The findings register and the reference cards: Findings, Model facts, Interference and Camera examples."],
      }),
      labEntry("upscale", {
        body: ["Make a better copy of a video or a shot, at 2x or 4K."],
        buttons: ["2x", "4K", "Improve"],
      }),
      labEntry("engines", {
        body: ["What is installed, what runs on this machine, and what the memory mode can hold."],
      }),
      {
        id: "forensics",
        title: "Forensics Lab",
        body: [
          "A separate workspace for media forensics, by case: preserve a file, examine it, record findings and write a report. It gives no universal authenticity verdict.",
        ],
        buttons: ["New case", "Acquire", "Record finding"],
        links: [{ href: "/rnd/forensics", label: "Open the Forensics Lab" }],
      },
      {
        id: "riemann",
        title: "Riemann Lab",
        body: [
          "A separate research workspace beside the Generation Lab and the Forensics Lab. It opens on Discover: eight guided questions about primes, the zeta function, compression and proof, each with a live sketch to play with, a real run on this machine and a plain reading of what it showed. The Advanced views are Atlas, Data, Experiments, Compare and Exports, and Evidence sits beside them: compute and explore the zeta function, run frozen research protocols or your own hypothesis with its own stopping rule, compare results, and pack a file into a .zre archive that restores byte for byte. Every run goes through the same queue and guardian as a render and keeps its record.",
          "It reports research results as research. Nothing in it is a proof of the Riemann hypothesis, and a result you define is labelled yours, never qualified.",
        ],
        links: [{ href: "/rnd/riemann", label: "Open the Riemann Lab" }],
      },
    ],
  },
  {
    id: "tools",
    title: "Templates, Models and the other tools",
    icon: "list",
    intro: "The Tools menu in the header holds the pages that show how the studio works. Most of them only read.",
    entries: [
      {
        id: "templates",
        title: "Templates",
        body: ["Every ComfyUI workflow behind each step of a film, with its pinned bytes. The one control that writes is Publish exact revision, which copies an exact revision into ComfyUI's library."],
        buttons: ["Publish exact revision"],
        links: [{ href: "/templates", label: "Open Templates" }],
      },
      {
        id: "models",
        title: "Models",
        body: ["Every model by what it does in a film, the adapters the studio trained, and the node packs that run them. It only reads."],
        links: [{ href: "/models", label: "Open Models" }],
      },
      {
        id: "telemetry",
        title: "Telemetry",
        body: ["What the machine has been doing: how long each render took, what had to be redone and why, and the case files behind them. Looking here never changes a take. Recipe advice is paused while the evidence is rebuilt."],
        links: [{ href: "/telemetry", label: "Open Telemetry" }],
      },
      {
        id: "logs",
        title: "Logs",
        body: ["Right now, the last hour, the pipeline map, events, jobs, the ComfyUI log and the store's write audit. Nothing on this page changes anything."],
        links: [{ href: "/logs", label: "Open Logs" }],
      },
      {
        id: "director-brain",
        title: "Director Brain",
        body: ["How the Director handled each turn of a project conversation, a first reply or the header chat: the path it took through its subsystems, a timeline of what each one did, what it read and could not read, the checks on its answer and what reached you. Replay steps through the stored events and two turns compare side by side. Nothing on this page changes anything or runs a turn again, and a trace shows what ran, not that the Director is right. Open it from a reply's Sources and timing."],
        links: [{ href: "/director", label: "Open Director Brain" }],
      },
      {
        id: "system",
        title: "System",
        body: ["Your machine: live hardware readings every 5 seconds, and the services the studio runs on. Start, stop and restart run the same control scripts as the command line. Stop and restart ask first."],
        buttons: ["▶ Start", "↻ Restart", "■ Stop"],
        links: [{ href: "/system", label: "Open System" }],
      },
      {
        id: "receipts",
        title: "Generation receipts",
        body: ["A Run's Generation Receipt reads, in order: its intent, the workflow package, the bindings, the submitted and executed graphs, the input and output files, the measurements and the human verdict. It only reads. Open one from a Run's link, or the newest from Generation receipts in the command palette."],
        links: [{ href: "/runs", label: "Open the receipts" }],
      },
      {
        id: "about",
        title: "About",
        body: ["Why the studio exists, the work it has made, one real receipt, and credit to the open models and tools it is built on."],
        links: [{ href: "/about", label: "Open About" }],
      },
      {
        id: "command-palette",
        title: "The command palette",
        body: ["⌘K, or Ctrl-K, opens it from any page. Type to jump to a page."],
      },
    ],
  },
  {
    id: "where-it-runs",
    title: "Where it runs",
    icon: "activity",
    intro: "The DGX Spark is the studio rig. The studio, ComfyUI and the local brains run there, and you work in a browser.",
    entries: [
      {
        id: "dgx-spark",
        title: "The DGX Spark",
        body: [
          "A GB10 with unified memory. Some methods run only there: they say DGX Spark in their names, or their page says so. Which machine runs each workflow is declared in one file, lib/system/hardware/workflow-hosts.json.",
        ],
        links: [{ href: "/system", label: "See this machine" }],
      },
      {
        id: "one-queue",
        title: "One queue",
        body: [
          "All GPU work goes through one queue, one job at a time, through the worker and the residency guardian, which checks memory first. /api/queue lists what is running and waiting, the Director's planning passes included: a pass runs the planner model, not a render, and the guardian waits for a pass that is writing before a render loads.",
          "The monitor chip in the header opens the work queue, with a stop switch on each task and Release stuck, which frees shots left showing generating when nothing is running.",
        ],
        buttons: ["Release stuck"],
      },
    ],
  },
  {
    id: "developers",
    title: "For developers",
    icon: "command",
    intro: "The studio's own HTTP routes are documented at /docs/api. The repository holds the rest.",
    entries: [
      {
        id: "api-reference",
        title: "The API reference",
        body: ["The studio's HTTP routes, for developers. All runtime data is written through them."],
        links: [{ href: GUIDE_API_HREF, label: "Open the API reference" }],
      },
      {
        id: "repository",
        title: "In the repository",
        body: [
          "AGENTS.md holds the operating rules. CONTEXT.md holds the domain language. docs/ holds the longer references, with a map in docs/README.md.",
        ],
      },
    ],
  },
] satisfies readonly GuideSection[]);

/** Every in-app link in the guide, in order, the API card's included. */
export function guideHrefs(sections: readonly GuideSection[] = STUDIO_GUIDE): string[] {
  return sections.flatMap((section) => [
    ...(section.links ?? []).map((link) => link.href),
    ...section.entries.flatMap((entry) => (entry.links ?? []).map((link) => link.href)),
  ]);
}

/** Every anchor the page renders: a section's id and each entry's. */
export function guideAnchors(sections: readonly GuideSection[] = STUDIO_GUIDE): string[] {
  return sections.flatMap((section) => [section.id, ...section.entries.map((entry) => entry.id)]);
}

/** The words a search reads in one entry. */
function entryText(entry: GuideEntry): string {
  return [entry.title, ...entry.body, ...(entry.steps ?? []), ...(entry.buttons ?? []), entry.director ?? "", entry.approve ?? "", entry.film ?? "",
    ...(entry.keys ?? []).map((key) => key.keys)].join(" ").toLowerCase();
}

/**
 * THE SEARCH. Every word typed must appear (case aside) in an entry, or in its section's title and intro. A section
 * whose own title and intro match keeps every entry; otherwise it keeps the entries that match, and a section with
 * none is left out. An empty query is the whole guide.
 */
export function searchGuide(query: string, sections: readonly GuideSection[] = STUDIO_GUIDE): GuideSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...sections];
  const all = (text: string) => words.every((word) => text.includes(word));
  return sections.flatMap((section) => {
    if (all(`${section.title} ${section.intro}`.toLowerCase())) return [section];
    const entries = section.entries.filter((entry) => all(`${section.title.toLowerCase()} ${entryText(entry)}`));
    return entries.length > 0 ? [{ ...section, entries }] : [];
  });
}
