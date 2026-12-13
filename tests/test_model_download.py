import hashlib
import io
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request

from everspark_lora_panel import model_download


class WeightDownloadTests(unittest.TestCase):
    def test_primary_weights_are_checked_and_cached_for_retry(self):
        weights = b"verified model"
        digest = hashlib.sha256(weights).hexdigest()
        primary = {"type": "Model", "name": "model.safetensors", "primary": True, "id": 21,
                   "downloadUrl": "https://civitai.com/api/download/models/9",
                   "hashes": {"SHA256": digest}}
        model = {"modelVersions": [{"id": 9, "files": [
            {"type": "Training Data", "name": "sidecar.safetensors", "downloadUrl": primary["downloadUrl"]},
            primary,
        ]}]}

        response = io.BytesIO(weights)
        response.status = 200
        response.headers = Message()
        response.headers["Content-Length"] = str(len(weights))
        response.headers["Content-Type"] = "application/octet-stream"
        url = "https://civitai.com/models/5?modelVersionId=9"
        with tempfile.TemporaryDirectory() as directory, patch.object(
            model_download.civitai, "fetch_model_data", return_value=model
        ), patch.object(model_download, "build_opener") as opener:
            opener.return_value.open.return_value = response
            updates = []
            path, actual = model_download.download_with_progress(
                url, Path(directory), "secret", lambda *snapshot: updates.append(snapshot),
            )
            self.assertEqual(path.read_bytes(), weights)
            self.assertEqual(actual, digest)
            self.assertEqual(updates[0], (0, len(weights), 0))
            self.assertEqual(updates[-1], (len(weights), len(weights), 0))
            self.assertEqual(model_download.download(url, Path(directory), "secret"), (path, digest))
            opener.return_value.open.assert_called_once()

    def test_download_redirect_drops_credentials_and_rejects_other_origins(self):
        request = Request("https://civitai.com/api/download/models/9", headers={"Authorization": "Bearer test"})
        redirect = model_download.WeightRedirect()
        changed = redirect.redirect_request(request, None, 302, "", {}, "https://blobs-b2.civitai.com/weights")
        self.assertFalse(changed.has_header("Authorization"))
        with self.assertRaises(ValueError):
            redirect.redirect_request(request, None, 302, "", {}, "https://example.org/weights")
