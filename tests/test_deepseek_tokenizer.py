import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("pack", ROOT / "scripts" / "pack.py")
PACK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACK)

SOURCE = ROOT / "packages" / "deepseek-tokenizer"
VOCAB_SHA256 = "54a75564c4f651eacebacef63a1101d5cb505fa0398b709b0ab929f11e713e49"


class DeepSeekTokenizerTest(unittest.TestCase):
    def test_package_is_deterministic_and_carries_official_vocabulary(self):
        name, data = PACK.package_bytes(SOURCE)
        self.assertEqual(name, "com.modu.tokenizer-deepseek-1.0.0.moduplugin")
        self.assertEqual(PACK.package_bytes(SOURCE)[1], data)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertEqual(
                archive.namelist(),
                ["LICENSE", "README.md", "assets/deepseek-v4.1.tiktoken", "manifest.json"],
            )
            manifest = json.loads(archive.read("manifest.json"))
            self.assertEqual(manifest["capabilities"], ["ai:tokenizer"])
            self.assertEqual(manifest["author"]["name"], "RuizeSun")
            self.assertEqual(manifest["minAppVersion"], "1.3.19")
            contribution = manifest["contributes"][0]
            self.assertEqual(contribution["kind"], "ai:tokenizer")
            self.assertEqual(contribution["tokenizers"][0]["models"], ["deepseek-*"])
            self.assertEqual(contribution["tokenizers"][0]["encoding"], "deepseek-v4.1")
            vocab = archive.read("assets/deepseek-v4.1.tiktoken")
            self.assertEqual(hashlib.sha256(vocab).hexdigest(), VOCAB_SHA256)
            self.assertEqual(len(vocab.splitlines()), 127997)
            self.assertLessEqual(len(data), 4 * 1024 * 1024)

    def test_tokenizer_validation_rejects_bad_declarations(self):
        changes = [
            ("capability", lambda m: m["capabilities"].clear()),
            ("schema", lambda m: m["contributes"][0].update(schema=2)),
            ("missing_vocab", lambda m: m["contributes"][0]["tokenizers"][0].update(vocab="assets/missing.tiktoken")),
            ("escape_vocab", lambda m: m["contributes"][0]["tokenizers"][0].update(vocab="../secret.tiktoken")),
            ("empty_models", lambda m: m["contributes"][0]["tokenizers"][0].update(models=[])),
            ("duplicate_contribution_id", lambda m: m["contributes"].append(dict(m["contributes"][0]))),
        ]
        for change, mutate in changes:
            with self.subTest(change=change), tempfile.TemporaryDirectory() as directory:
                source = Path(directory) / "deepseek-tokenizer"
                shutil.copytree(SOURCE, source)
                path = source / "manifest.json"
                manifest = json.loads(path.read_text(encoding="utf-8"))
                mutate(manifest)
                path.write_text(json.dumps(manifest), encoding="utf-8")
                with self.assertRaises(ValueError):
                    PACK.package_bytes(source)

    def test_existing_file_with_wrong_extension_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            source = shutil.copytree(SOURCE, Path(directory) / "tokenizer")
            path = source / "manifest.json"
            manifest = json.loads(path.read_text(encoding="utf-8"))
            manifest["contributes"][0]["tokenizers"][0]["vocab"] = "README.md"
            path.write_text(json.dumps(manifest), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, r"\.tiktoken"):
                PACK.package_bytes(source)

    def test_only_declared_vocabularies_get_the_larger_file_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            source = shutil.copytree(SOURCE, Path(directory) / "tokenizer")
            for name in ("extra.bin", "undeclared.tiktoken"):
                with self.subTest(name=name):
                    extra = source / name
                    extra.write_bytes(bytes(1024 * 1024))
                    PACK.package_bytes(source)
                    with extra.open("ab") as stream:
                        stream.write(b"x")
                    with self.assertRaisesRegex(ValueError, "per-file"):
                        PACK.package_bytes(source)
                    extra.unlink()
            vocab = source / "assets/deepseek-v4.1.tiktoken"
            with vocab.open("wb") as stream:
                stream.truncate(16 * 1024 * 1024 + 1)
            with self.assertRaisesRegex(ValueError, "per-file"):
                PACK.package_bytes(source)

    def test_manifest_has_its_own_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            source = shutil.copytree(SOURCE, Path(directory) / "tokenizer")
            path = source / "manifest.json"
            path.write_bytes(path.read_bytes().ljust(64 * 1024 + 1))
            with self.assertRaisesRegex(ValueError, "manifest.json"):
                PACK.package_bytes(source)

    def test_size_limits_include_fallback_license_and_zip_directory(self):
        for source, prefix in [(ROOT / "packages/text-tools", "STANDARD"), (SOURCE, "MAX")]:
            with self.subTest(package=source.name):
                data = PACK.package_bytes(source)[1]
                with zipfile.ZipFile(io.BytesIO(data)) as archive:
                    extracted = sum(item.file_size for item in archive.infolist())
                    self.assertIn("LICENSE", archive.namelist())
                for suffix, size in [("EXTRACTED_BYTES", extracted), ("PACKAGE_BYTES", len(data))]:
                    constant = f"{prefix}_{suffix}"
                    with patch.object(PACK, constant, size):
                        self.assertEqual(PACK.package_bytes(source)[1], data)
                    with patch.object(PACK, constant, size - 1):
                        with self.assertRaisesRegex(ValueError, "size limit"):
                            PACK.package_bytes(source)


if __name__ == "__main__":
    unittest.main()
