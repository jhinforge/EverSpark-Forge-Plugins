"""Stage one Civitai model weight file for the client's archive job."""
import hashlib
from http.client import HTTPException
import os
import re
from pathlib import Path
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .import_tools import civitai_fetcher as civitai
from .importer import CIVITAI_HOSTS


DOWNLOAD_HOST_SUFFIXES = (".civitai.com", ".civitai.red", ".r2.cloudflarestorage.com",
                          ".r2.dev", ".backblazeb2.com")
CHUNK = 4 * 1024 * 1024
SUFFIXES = {".safetensors", ".ckpt"}


def validated_url(url, *, redirect=False):
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower()
    allowed = host in CIVITAI_HOSTS or (redirect and host.endswith(DOWNLOAD_HOST_SUFFIXES))
    if parsed.scheme != "https" or parsed.netloc.lower() != host or not allowed:
        raise ValueError("不支持此 Civitai 模型下载地址或跳转目标。")
    return parsed


class WeightRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        host = validated_url(newurl, redirect=True).hostname
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected is not None and host != urlsplit(req.full_url).hostname:
            redirected.remove_header("Authorization")
        return redirected


def _weight(version):
    candidates = [file for file in version.get("files", []) if isinstance(file, dict)
                  and file.get("type") == "Model" and isinstance(file.get("downloadUrl"), str)
                  and Path(str(file.get("name") or "")).suffix.lower() in SUFFIXES]
    if not candidates:
        raise ValueError("这个 Civitai 版本没有可归档的 .safetensors 或 .ckpt 权重。")
    return next((file for file in candidates if file.get("primary") is True), candidates[0])


def _hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download_with_progress(model_url, temp, token, progress=None):
    validated_url(model_url)
    partial = None
    try:
        model_id, version_id = civitai.parse_civitai_url(model_url)
        model = civitai.fetch_model_data(model_id, token)
        version = civitai.select_model_version(model, version_id)
        weight = _weight(version)
        url = weight["downloadUrl"]
        validated_url(url)
        suffix = Path(weight["name"]).suffix.lower()
        advertised = str((weight.get("hashes") or {}).get("SHA256") or "").lower()
        expected = advertised if re.fullmatch(r"[a-f0-9]{64}", advertised) else None
        identity = hashlib.sha256(f"{model_id}:{version.get('id')}:{weight.get('id')}:{url}:{expected}".encode()).hexdigest()
        directory = temp / "model-uploads"
        directory.mkdir(parents=True, exist_ok=True)
        if not directory.resolve().is_relative_to(temp):
            raise ValueError("模型暂存目录必须位于所设临时目录内。")
        cached = directory / (identity + suffix)
        if cached.is_file() and not cached.is_symlink() and cached.stat().st_size:
            actual = _hash(cached)
            if not expected or actual == expected:
                return cached, actual

        partial = cached.with_suffix(suffix + ".part")
        partial.unlink(missing_ok=True)
        request = Request(url, headers=civitai.build_headers(token))
        digest = hashlib.sha256()
        size = 0
        with build_opener(WeightRedirect).open(request, timeout=60) as response, partial.open("xb") as output:
            kind = response.headers.get_content_type()
            total = response.headers.get("Content-Length", "")
            if response.status != 200 or kind.startswith("text/") or kind == "application/json":
                raise ValueError("Civitai 未返回模型权重文件。")
            total_bytes = int(total) if total.isdecimal() else None
            last_time, last_size = monotonic(), 0
            if progress:
                progress(0, total_bytes, 0)
            while block := response.read1(CHUNK):
                digest.update(block)
                output.write(block)
                size += len(block)
                now = monotonic()
                if progress and now - last_time >= 0.5:
                    progress(size, total_bytes, (size - last_size) / (now - last_time))
                    last_time, last_size = now, size
        if progress:
            progress(size, total_bytes, 0)
        actual = digest.hexdigest()
        if not size or (total.isdecimal() and size != int(total)) or (expected and actual != expected):
            raise ValueError("Civitai 权重下载不完整或校验失败。")
        if not total.isdecimal() and not expected:
            raise ValueError("Civitai 未提供文件大小或校验值，无法确认权重下载完整。")
        os.replace(partial, cached)
        return cached, actual
    except HTTPError as exc:
        raise ValueError(f"Civitai 模型下载失败（HTTP {exc.code}）。") from None
    except (URLError, TimeoutError, HTTPException, RuntimeError):
        raise ValueError("无法下载 Civitai 模型，请检查链接、网络和 API Key。") from None
    finally:
        if partial is not None:
            partial.unlink(missing_ok=True)


# Keep the entry point used by older clients.
download = download_with_progress
