#!/usr/bin/env python3
"""HOW A TEXT ENCODER'S OWN TOKENIZER SPLITS WORDS (trigger check 2026-11-15; whole texts 2026-11-23).

    trigger_tokens.py <text-encoder.safetensors> <trigger> [<trigger> ...]
      -> one JSON line: {"ok": true, "encoder": {"file", "vocab"},
                         "results": [{"trigger", "start": [{"piece", "text", "word"}], "mid": [...]}]}

    trigger_tokens.py --text <text-encoder.safetensors>          stdin: {"text": "..."}
      -> one JSON line: {"ok": true, "tokenizer": {...}, "pieces": [{"piece", "text", "word", "id", "start", "end"}]}
         LTX 2.5's clip words, with the Gemma tokenizer inside the encoder file (run with the cockpit interpreter).

    trigger_tokens.py --text-klein <ComfyUI root>                 stdin: {"text": "..."}
      -> the same shape, for a still's words, with the tokenizer ComfyUI's FLUX.2 klein lanes use (run with
         ComfyUI's OWN interpreter, which carries the transformers class ComfyUI builds it with).

## Why this exists

The owner trained Bandwidth on the trigger "hband", and headbands kept appearing in her takes, with the adapter
and without it (LTX_2_5_REFERENCE "the headband again"). Read with the tokenizer the LTX text encoder actually uses,
"hband" is two pieces, "h" + "band", and "band" is a word the model knows. Nobody can see a split by eye, so the Train
tab asks this script before a trigger is typed into thirty captions, and the Lab's Word check (2026-11-23, issue #276)
asks it how every word of a still's or a clip's words is split.

## What it reads

LTX (clip words, and the trigger check): the Gemma tokenizer ships INSIDE the LTX text-encoder safetensors as the
uint8 tensor `tokenizer_json`. This reads the file's header and that one tensor (a seek, not the 15-26 GB of weights)
and builds the tokenizer with the `tokenizers` library, as ComfyUI's own `_Gemma4Tokenizer` does
(comfy/text_encoders/gemma4.py: `Tokenizer.from_str`, `encode(text, add_special_tokens=False)`). CLIPTextEncode
leaves the LTX tokenizer's skip_template on, so the words are encoded as typed. A trigger is encoded twice: at the
start of a caption ("bndwdth stands ...") and after a space ("... of bndwdth ..."), because SentencePiece marks a word
start with "▁" and the two can split differently ("zbw" is z+bw at the start and zb+w after a space). A whole text is
encoded once, as it stands.

FLUX.2 klein (still words): its encoder file, qwen_3_4b.safetensors, carries NO tokenizer (read on the Spark
2026-11-23: its header holds only weights). ComfyUI v0.45.0's KleinTokenizer builds one from the files in its own
checkout, comfy/text_encoders/qwen25_tokenizer, with transformers' Qwen2Tokenizer, and reads the words inside its chat
template. This mode does not copy any of that: it reads the template, the tokenizer folder's name and the tokenizer
class's name out of ComfyUI's comfy/text_encoders/flux.py (parsed, never imported: importing comfy would start its
device management), refuses if their shape is not the one described here, then builds the tokenizer with that class
from that folder and encodes the words inside that template, exactly as ComfyUI's SDTokenizer calls it
(`tokenizer(text)["input_ids"]`). Only the pieces that fall inside the artist's words are returned.

A piece is reported `word: true` when, without its word-start marker and in lower case, it is letters only and the
vocabulary also holds it as a whole word (the marker + the piece). That is the model's own evidence that the piece
means something by itself. Deciding what to flag (length, short common words) is the caller's
(lib/training/trigger-check.ts), so the rule is tested in TypeScript; this script only reports what the tokenizer does.

`start` and `end` are UTF-16 offsets into the posted words (JavaScript's), mapped from the tokenizer's own character
offsets, so a piece is `text.slice(start, end)` on the page. Nothing is written. CPU only.
"""
import ast
import hashlib
import json
import os
import re
import struct
import sys
import unicodedata

MAX_TEXT = 6000
MAX_STDIN = 64 * 1024
LTX_MARK = "▁"
KLEIN_MARK = "Ġ"


class Refusal(Exception):
    """A fixed answer: `code` names it for the caller, which owns the sentence the artist reads."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def read_tokenizer_json(path):
    with open(path, "rb") as handle:
        size = struct.unpack("<Q", handle.read(8))[0]
        if size <= 0 or size > 64 * 1024 * 1024:
            raise Refusal("unreadable")
        header = json.loads(handle.read(size))
        entry = header.get("tokenizer_json")
        if not entry:
            raise Refusal("no-tokenizer")
        start, end = entry["data_offsets"]
        handle.seek(8 + size + start)
        raw = handle.read(end - start)
    return bytes(raw)


def load_tokenizer(path):
    from tokenizers import Tokenizer
    raw = read_tokenizer_json(path)
    return Tokenizer.from_str(raw.decode("utf-8")), raw


def piece_is_word(vocab, mark, bare, spelled=None):
    """The vocabulary also holds this piece, lower-cased, as a whole word: the marker + the piece."""
    if not bare or not bare.isalpha():
        return False
    return (mark + (spelled(bare.lower()) if spelled else bare.lower())) in vocab


def describe(tokenizer, vocab, text):
    pieces = []
    for piece in tokenizer.encode(text, add_special_tokens=False).tokens:
        bare = piece.lstrip(LTX_MARK)
        pieces.append({"piece": piece, "text": bare, "word": piece_is_word(vocab, LTX_MARK, bare)})
    return pieces


def utf16_offsets(text):
    """offsets[i] is where the i-th character of `text` starts in UTF-16 code units; offsets[len] is the length."""
    out = [0]
    for character in text:
        out.append(out[-1] + (2 if ord(character) > 0xFFFF else 1))
    return out


def read_text():
    raw = sys.stdin.buffer.read(MAX_STDIN + 1)
    if len(raw) > MAX_STDIN:
        raise Refusal("too-long")
    try:
        body = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise Refusal("bad-input")
    text = body.get("text") if isinstance(body, dict) else None
    if not isinstance(text, str) or not text.strip():
        raise Refusal("bad-input")
    if len(text) > MAX_TEXT:
        raise Refusal("too-long")
    return text


def ltx_text_pieces(path, text):
    import tokenizers
    tokenizer, raw = load_tokenizer(path)
    vocab = tokenizer.get_vocab()
    encoding = tokenizer.encode(text, add_special_tokens=False)
    units = utf16_offsets(text)
    pieces = []
    for piece, token_id, (start, end) in zip(encoding.tokens, encoding.ids, encoding.offsets):
        bare = piece.lstrip(LTX_MARK)
        pieces.append({"piece": piece, "text": bare, "word": piece_is_word(vocab, LTX_MARK, bare), "id": token_id,
                       "start": units[start], "end": units[end]})
    return {
        "encoderFile": os.path.basename(path),
        "carriesTokenizer": True,
        "files": [{"name": "tokenizer_json", "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)}],
        "vocab": len(vocab),
        "library": f"tokenizers {tokenizers.__version__}",
        "template": None,
    }, pieces


def _string_in(node):
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None


def klein_source(comfy_root):
    """KleinTokenizer's template, its Qwen tokenizer's folder and class, read from ComfyUI's own source (never imported)."""
    source_file = os.path.join(comfy_root, "comfy", "text_encoders", "flux.py")
    try:
        with open(source_file, encoding="utf-8") as handle:
            tree = ast.parse(handle.read())
    except (OSError, SyntaxError, ValueError):
        raise Refusal("no-comfy-source")
    classes = {node.name: node for node in tree.body if isinstance(node, ast.ClassDef)}
    klein, qwen = classes.get("KleinTokenizer"), classes.get("Qwen3Tokenizer")
    if klein is None or qwen is None:
        raise Refusal("comfy-shape")
    templates = [_string_in(node.value) for node in ast.walk(klein) if isinstance(node, ast.Assign)
                 and any(isinstance(target, ast.Attribute) and target.attr == "llama_template" for target in node.targets)]
    templates = [template for template in templates if template is not None]
    folders, classes_named = [], []
    for node in ast.walk(qwen):
        if isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == "tokenizer_path" for target in node.targets):
            if isinstance(node.value, ast.Call):
                folders += [_string_in(argument) for argument in node.value.args if _string_in(argument) is not None]
        if isinstance(node, ast.keyword) and node.arg == "tokenizer_class" and isinstance(node.value, ast.Name):
            classes_named.append(node.value.id)
    imported = {alias.name for node in tree.body if isinstance(node, ast.ImportFrom) and node.module == "transformers" for alias in node.names}
    if len(templates) != 1 or templates[0].count("{}") != 1 or re.search(r"[{}]", templates[0].replace("{}", "", 1)) \
            or len(folders) != 1 or not re.fullmatch(r"[A-Za-z0-9_]+", folders[0]) \
            or classes_named != ["Qwen2Tokenizer"] or "Qwen2Tokenizer" not in imported:
        raise Refusal("comfy-shape")
    return templates[0], os.path.join(comfy_root, "comfy", "text_encoders", folders[0]), source_file


def comfy_version(comfy_root):
    try:
        with open(os.path.join(comfy_root, "comfyui_version.py"), encoding="utf-8") as handle:
            found = re.search(r"__version__\s*=\s*[\"']([^\"']+)[\"']", handle.read())
        return found.group(1) if found else None
    except OSError:
        return None


def close_composed_gaps(text, spans):
    """The Qwen tokenizer normalizes the words to NFC first, and the offsets it reports for a character that NFC
    composed cover only its first part: "e" + U+0301 is one piece at (0, 1), and U+0301 lies under no piece, so the
    reading would be refused for a gap. Each piece takes the characters after it, up to the next piece, that are marks
    or that NFC composes into its last character (read on the Spark 2026-11-23: "e\u0301", "A\u030angstrom", Hangul
    jamo). A byte-level tokenizer drops no byte, so only normalization leaves such a gap. `spans` are code points."""
    out = []
    for index, (start, end) in enumerate(spans):
        following = spans[index + 1][0] if index + 1 < len(spans) else len(text)
        reach = end
        while end > start and reach < following and (unicodedata.category(text[reach]).startswith("M")
                                                     or len(unicodedata.normalize("NFC", text[end - 1:reach + 1])) == 1):
            reach += 1
        out.append((start, reach))
    return out


def klein_text_pieces(comfy_root, text):
    template, folder, source_file = klein_source(comfy_root)
    if not os.path.isdir(folder):
        raise Refusal("no-tokenizer")
    try:
        import transformers
        from transformers import Qwen2Tokenizer
    except ImportError:
        raise Refusal("no-transformers")
    tokenizer = Qwen2Tokenizer.from_pretrained(folder)
    vocab = tokenizer.get_vocab()
    whole = template.format(text)
    lo, hi = template.index("{}"), template.index("{}") + len(text)
    ids = tokenizer(whole)["input_ids"]
    mapped = tokenizer(whole, return_offsets_mapping=True)
    if list(mapped["input_ids"]) != list(ids):
        raise Refusal("unreadable")
    pre = tokenizer.backend_tokenizer.pre_tokenizer

    def spelled(word):
        """The vocabulary's spelling of a word after a space, by the tokenizer's own pre-tokenizer (byte-level)."""
        parts = pre.pre_tokenize_str(" " + word)
        return parts[0][0][1:] if len(parts) == 1 and parts[0][0].startswith(KLEIN_MARK) else "\0"

    units = utf16_offsets(text)
    inside = [(token_id, piece, max(start, lo) - lo, min(end, hi) - lo)
              for token_id, piece, (start, end) in zip(ids, tokenizer.convert_ids_to_tokens(ids), mapped["offset_mapping"])
              if not (end <= lo or start >= hi)]  # the template's own pieces are left out
    spans = close_composed_gaps(text, [(start, end) for _, _, start, end in inside])
    pieces = []
    for (token_id, piece, _, _), (start, end) in zip(inside, spans):
        bare = unicodedata.normalize("NFC", text[start:end]).lstrip(" ")  # what the tokenizer read: the words in NFC
        pieces.append({"piece": piece, "text": bare, "word": piece_is_word(vocab, KLEIN_MARK, bare, spelled), "id": token_id,
                       "start": units[start], "end": units[end]})
    files = []
    for name in sorted(os.listdir(folder)):
        full = os.path.join(folder, name)
        if os.path.isfile(full):
            with open(full, "rb") as handle:
                data = handle.read()
            files.append({"name": name, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
    with open(source_file, "rb") as handle:
        source_sha = hashlib.sha256(handle.read()).hexdigest()
    return {
        "encoderFile": None,
        "carriesTokenizer": False,
        "files": files,
        "vocab": len(vocab),
        "library": f"transformers {transformers.__version__} {type(tokenizer).__name__}",
        "template": template,
        "folder": "comfy/text_encoders/" + os.path.basename(folder),
        "comfyVersion": comfy_version(comfy_root),
        "source": {"file": "comfy/text_encoders/flux.py", "sha256": source_sha},
    }, pieces


def text_main(mode, target):
    try:
        text = read_text()
        identity, pieces = ltx_text_pieces(target, text) if mode == "--text" else klein_text_pieces(target, text)
    except Refusal as refusal:
        print(json.dumps({"ok": False, "code": refusal.code}))
        return 1
    except Exception as error:  # an unreadable file is an answer, not a crash; the detail goes to the log only
        print(f"trigger_tokens: {type(error).__name__}: {error}", file=sys.stderr)
        print(json.dumps({"ok": False, "code": "unreadable"}))
        return 1
    print(json.dumps({"ok": True, "tokenizer": identity, "pieces": pieces}))
    return 0


def main(argv):
    if len(argv) == 3 and argv[1] in ("--text", "--text-klein"):
        return text_main(argv[1], argv[2])
    if len(argv) < 3 or argv[1].startswith("--"):
        print(json.dumps({"ok": False, "error": "usage: trigger_tokens.py <text-encoder.safetensors> <trigger> [...]"}))
        return 2
    path, triggers = argv[1], argv[2:]
    try:
        tokenizer, _ = load_tokenizer(path)
    except Refusal as refusal:
        message = "This text encoder carries no tokenizer_json tensor." if refusal.code == "no-tokenizer" else "The tokenizer could not be read."
        print(json.dumps({"ok": False, "error": message}))
        return 1
    except Exception as error:  # an unreadable file is an answer, not a crash
        print(json.dumps({"ok": False, "error": f"The tokenizer could not be read: {error}"}))
        return 1
    vocab = tokenizer.get_vocab()
    results = [{"trigger": t, "start": describe(tokenizer, vocab, t), "mid": describe(tokenizer, vocab, " " + t)} for t in triggers]
    print(json.dumps({"ok": True, "encoder": {"file": path.rsplit("/", 1)[-1], "vocab": len(vocab)}, "results": results}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
