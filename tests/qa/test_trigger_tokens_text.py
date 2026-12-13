"""lib/qa/trigger_tokens.py's whole-text modes (issue #276, part 1), run as a program with a SYNTHETIC tokenizer.

No real encoder, no download, no model: a tiny Gemma-shaped BPE tokenizer (spaces become "▁", as the LTX tokenizer's
normalizer does) is built with the `tokenizers` library and written as the uint8 `tokenizer_json` tensor of a small
safetensors file, the layout the LTX text encoder ships. Held:
  - the text mode's pieces are the trigger mode's own pieces on the same file (start form for the first word, the
    mid-sentence form after a space), with the same `word` rule;
  - offsets are UTF-16 (an emoji is two units) and the pieces cover the words with no gap;
  - the tokenizer's bytes are hashed as read, and a file with no tokenizer, words that are too long, and words that
    are not JSON are refused by code, never by an error's text;
  - the klein mode reads KleinTokenizer's template, folder and class out of a ComfyUI source by parsing it, and
    refuses a source of another shape before it loads anything;
  - a character the klein tokenizer's NFC normalizer composed is covered whole (its offsets cover only the first part),
    and no other gap is closed.
"""
import hashlib, importlib.util, json, os, pathlib, struct, subprocess, sys, tempfile, unittest

SCRIPT = pathlib.Path(sys.argv.pop(1)).resolve()

VOCAB = ["<unk>", "h", "b", "a", "n", "d", "w", "i", "t", "B", "▁", "😀", "ba", "ban", "band", "▁h", "▁band", "wi", "wid",
         "widt", "width", "▁width", "▁B", "▁Ba", "▁Ban", "▁Band", "▁😀", "▁b"]
MERGES = [("b", "a"), ("ba", "n"), ("ban", "d"), ("▁", "h"), ("▁", "band"), ("w", "i"), ("wi", "d"), ("wid", "t"),
          ("widt", "h"), ("▁", "B"), ("▁B", "a"), ("▁Ba", "n"), ("▁Ban", "d"), ("▁", "😀"), ("▁", "b")]


def tokenizer_json():
    from tokenizers import Tokenizer, normalizers
    from tokenizers.models import BPE
    tokenizer = Tokenizer(BPE(vocab={piece: index for index, piece in enumerate(VOCAB)}, merges=MERGES, unk_token="<unk>"))
    tokenizer.normalizer = normalizers.Replace(" ", "▁")
    return tokenizer.to_str().encode("utf-8")


def safetensors(path, tensors):
    header, blob = {}, b""
    for name, data in tensors.items():
        header[name] = {"dtype": "U8", "shape": [len(data)], "data_offsets": [len(blob), len(blob) + len(data)]}
        blob += data
    raw = json.dumps(header).encode()
    with open(path, "wb") as handle:
        handle.write(struct.pack("<Q", len(raw)) + raw + blob)


def run(*args, stdin=None):
    out = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), *args], input=stdin, capture_output=True, timeout=60,
                         env={**os.environ, "CUDA_VISIBLE_DEVICES": ""})
    return json.loads(out.stdout.decode().strip().splitlines()[-1]), out.returncode


class TextModes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        cls.raw = tokenizer_json()
        cls.encoder = os.path.join(cls.dir.name, "encoder.safetensors")
        safetensors(cls.encoder, {"model.norm.weight": b"\0\0\0\0", "tokenizer_json": cls.raw})
        cls.bare = os.path.join(cls.dir.name, "bare.safetensors")
        safetensors(cls.bare, {"model.norm.weight": b"\0\0\0\0"})

    @classmethod
    def tearDownClass(cls):
        cls.dir.cleanup()

    def text(self, words, target=None, mode="--text"):
        return run(mode, target or self.encoder, stdin=json.dumps({"text": words}).encode())

    def test_text_pieces_are_the_trigger_checks_own(self):
        trigger, code = run(self.encoder, "hband", "Bandwidth")
        self.assertEqual(code, 0)
        rows = {row["trigger"]: row for row in trigger["results"]}
        triple = lambda pieces: [(p["piece"], p["text"], p["word"]) for p in pieces]
        alone, code = self.text("hband")
        self.assertEqual(code, 0)
        self.assertEqual(triple(alone["pieces"]), triple(rows["hband"]["start"]))
        self.assertEqual(triple(alone["pieces"]), [("h", "h", True), ("band", "band", True)])
        after, _ = self.text("hband Bandwidth")
        self.assertEqual(triple([p for p in after["pieces"] if p["start"] >= 5]), triple(rows["Bandwidth"]["mid"]))
        self.assertEqual(triple(rows["Bandwidth"]["mid"]), [("▁Band", "Band", True), ("width", "width", True)])

    def test_offsets_are_utf16_and_cover_the_words(self):
        words = "hband Bandwidth 😀 band"
        answer, code = self.text(words)
        self.assertEqual(code, 0)
        pieces = answer["pieces"]
        self.assertEqual([p["piece"] for p in pieces], ["h", "band", "▁Band", "width", "▁😀", "▁band"])
        self.assertEqual([(p["start"], p["end"]) for p in pieces], [(0, 1), (1, 5), (5, 10), (10, 15), (15, 18), (18, 23)])
        self.assertEqual(len(words.encode("utf-16-le")) // 2, 23)
        self.assertEqual([p["id"] for p in pieces], [VOCAB.index(p["piece"]) for p in pieces])
        self.assertFalse(pieces[4]["word"], "an emoji is no word")
        reach = 0
        for p in pieces:
            self.assertLessEqual(p["start"], reach)
            reach = max(reach, p["end"])
        self.assertEqual(reach, 23)

    def test_the_tokenizer_is_named_and_hashed_as_read(self):
        answer, _ = self.text("band")
        tokenizer = answer["tokenizer"]
        self.assertEqual(tokenizer["encoderFile"], "encoder.safetensors")
        self.assertEqual(tokenizer["files"], [{"name": "tokenizer_json", "sha256": hashlib.sha256(self.raw).hexdigest(), "bytes": len(self.raw)}])
        self.assertEqual(tokenizer["vocab"], len(VOCAB))
        self.assertRegex(tokenizer["library"], r"^tokenizers \d")

    def test_refusals_are_codes_never_error_text(self):
        self.assertEqual(self.text("band", self.bare), ({"ok": False, "code": "no-tokenizer"}, 1))
        self.assertEqual(self.text("b" * 6001), ({"ok": False, "code": "too-long"}, 1))
        self.assertEqual(run("--text", self.encoder, stdin=b"not json"), ({"ok": False, "code": "bad-input"}, 1))
        self.assertEqual(self.text("   "), ({"ok": False, "code": "bad-input"}, 1))
        missing, code = self.text("band", os.path.join(self.dir.name, "absent.safetensors"))
        self.assertEqual((missing, code), ({"ok": False, "code": "unreadable"}, 1))

    def comfy(self, source):
        root = tempfile.mkdtemp(dir=self.dir.name)
        os.makedirs(os.path.join(root, "comfy", "text_encoders"))
        with open(os.path.join(root, "comfy", "text_encoders", "flux.py"), "w", encoding="utf-8") as handle:
            handle.write(source)
        return root

    def test_the_klein_mode_reads_comfyuis_source_and_refuses_another_shape(self):
        shaped = '''import os
from transformers import T5TokenizerFast, Qwen2Tokenizer
class Qwen3Tokenizer(object):
    def __init__(self, embedding_directory=None, tokenizer_data={}):
        tokenizer_path = os.path.join(os.path.dirname(os.path.realpath(__file__)), "qwen25_tokenizer")
        super().__init__(tokenizer_path, tokenizer_class=Qwen2Tokenizer)
class KleinTokenizer(object):
    def __init__(self, embedding_directory=None, tokenizer_data={}, name="qwen3_4b"):
        self.llama_template = "<|im_start|>user\\n{}<|im_end|>\\n<|im_start|>assistant\\n"
'''
        root = self.comfy(shaped)
        self.assertEqual(self.text("band", root, "--text-klein"), ({"ok": False, "code": "no-tokenizer"}, 1), "the shape is read; its folder is missing")
        os.makedirs(os.path.join(root, "comfy", "text_encoders", "qwen25_tokenizer"))
        answer, _ = self.text("band", root, "--text-klein")
        self.assertIn(answer["code"], ("no-transformers", "unreadable"), "past the shape check: what is left is building the tokenizer")
        template = "user\\n{}"
        self.assertIn(template, shaped)
        for wrong in (shaped.replace("Qwen2Tokenizer)", "OtherTokenizer)"), shaped.replace(template, "user\\n{} {}"), shaped.replace(template, "user\\n{x}"),
                      shaped.replace(template, "user\\n{}}"), shaped.replace('"qwen25_tokenizer"', '"../elsewhere"'),
                      shaped.replace("class KleinTokenizer", "class Other"), "this is ( not python"):
            self.assertEqual(self.text("band", self.comfy(wrong), "--text-klein"), ({"ok": False, "code": "comfy-shape" if wrong != "this is ( not python" else "no-comfy-source"}, 1), wrong[-60:])
        self.assertEqual(self.text("band", os.path.join(self.dir.name, "nowhere"), "--text-klein"), ({"ok": False, "code": "no-comfy-source"}, 1))

    def test_nfc_composed_characters_leave_no_gap_and_nothing_else_is_closed(self):
        spec = importlib.util.spec_from_file_location("trigger_tokens_under_test", SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        close = module.close_composed_gaps
        # The offsets ComfyUI 0.45's Qwen2Tokenizer reported on the Spark, 2026-11-23, for decomposed words.
        self.assertEqual(close("e\u0301", [(0, 1)]), [(0, 2)])
        self.assertEqual(close("cafe\u0301 au lait", [(0, 2), (2, 4), (5, 8), (8, 11), (11, 13)]), [(0, 2), (2, 5), (5, 8), (8, 11), (11, 13)])
        self.assertEqual(close("A\u030angstrom", [(0, 1), (2, 4), (4, 9)]), [(0, 2), (2, 4), (4, 9)])
        self.assertEqual(close("\u1100\u1161\u11a8 x", [(0, 1), (3, 5)]), [(0, 3), (3, 5)], "Hangul jamo compose into one syllable")
        self.assertEqual(close("e\u0301\u0323 x", [(0, 1), (2, 3), (3, 5)]), [(0, 2), (2, 3), (3, 5)])
        # A gap no composition explains stays a gap, for the caller to refuse; shared characters are left alone.
        self.assertEqual(close("ab", [(0, 1)]), [(0, 1)])
        self.assertEqual(close("a b", [(0, 1), (2, 3)]), [(0, 1), (2, 3)])
        self.assertEqual(close("\U0001F600x", [(0, 1), (0, 1), (1, 2)]), [(0, 1), (0, 1), (1, 2)])


if __name__ == "__main__":
    unittest.main(verbosity=1)
