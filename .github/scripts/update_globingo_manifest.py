#!/usr/bin/env python3
"""`globingo/patch/manifest.json`을 저장소 안의 실제 파일과 맞춰 자동 갱신합니다.

`globingo/patch/quizzes/`, `globingo/patch/images/`, `globingo/patch/packs/` 아래
파일이 바뀌면 GitHub Actions가 이 스크립트를 실행해 manifest의 `quizzes`/`images`/
`packs` 항목(경로·sha256)을 다시 계산하고, 내용이 실제로 달라졌을 때만

    version   = 기존 version + 1
    updatedAt = 현재 UTC 시각 (예: 2026-12-13T12:00:00Z)

으로 manifest.json을 덮어씁니다. 달라진 것이 없으면 파일을 건드리지 않습니다
(워크플로우도 커밋하지 않습니다).

사용 예:
    python3 .github/scripts/update_globingo_manifest.py
    python3 .github/scripts/update_globingo_manifest.py --patch-dir globingo/patch --dry-run

종료 코드:
    0  정상 (변경 있음/없음 모두). 변경 여부는 GITHUB_OUTPUT의 `changed`로 전달
    1  manifest 또는 패치 JSON을 읽을 수 없을 때 (manifest는 그대로 둠)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, NoReturn

# 앱이 인식하는 문제 카테고리 (globingo/tools/build_patch_manifest.py와 동일)
CATEGORY_KEYS = [
    "countries",
    "flags",
    "capitals",
    "foods",
    "landmarks",
    "people",
]


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def utc_now_iso() -> str:
    return (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def fail(message: str) -> NoReturn:
    print(f"오류: {message}", file=sys.stderr)
    raise SystemExit(1)


def warn(message: str) -> None:
    print(f"경고: {message}", file=sys.stderr)


def set_output(name: str, value: str) -> None:
    """GitHub Actions 스텝 출력(GITHUB_OUTPUT)에 값을 남깁니다."""
    output_path = os.environ.get("GITHUB_OUTPUT")
    if not output_path:
        return
    with open(output_path, "a", encoding="utf-8") as handle:
        handle.write(f"{name}={value}\n")


def load_json(path: Path, what: str) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        fail(f"{what} JSON을 읽을 수 없습니다: {path} ({error})")
    except OSError as error:
        fail(f"{what} 파일을 열 수 없습니다: {path} ({error})")


def collect_quizzes(patch_dir: Path) -> dict[str, dict[str, str]]:
    quizzes: dict[str, dict[str, str]] = {}
    quizzes_dir = patch_dir / "quizzes"
    if not quizzes_dir.is_dir():
        return quizzes
    for path in sorted(quizzes_dir.glob("*.json")):
        key = path.stem
        if key not in CATEGORY_KEYS:
            warn(f"알 수 없는 카테고리라 건너뜁니다: {path.relative_to(patch_dir)}")
            continue
        data = load_json(path, "문제 파일")
        if not isinstance(data, list) or not data:
            fail(f"문제 목록이 비어 있거나 형식이 다릅니다: {path}")
        quizzes[key] = {
            "path": f"quizzes/{path.name}",
            "sha256": sha256_of(path),
        }
    return quizzes


def collect_images(patch_dir: Path) -> dict[str, dict[str, str]]:
    # 빌드 스크립트와 같은 규칙: images/<상대경로> → 키 `assets/images/<상대경로>`
    images: dict[str, dict[str, str]] = {}
    images_dir = patch_dir / "images"
    if not images_dir.is_dir():
        return images
    for path in sorted(p for p in images_dir.rglob("*") if p.is_file()):
        rel = path.relative_to(images_dir).as_posix()
        images[f"assets/images/{rel}"] = {
            "path": f"images/{rel}",
            "sha256": sha256_of(path),
        }
    return images


def collect_packs(
    patch_dir: Path, existing: dict[str, Any] | None
) -> list[dict[str, Any]]:
    packs_dir = patch_dir / "packs"
    if not packs_dir.is_dir():
        return []

    index_path = packs_dir / "index.json"
    if index_path.is_file():
        entries = load_json(index_path, "문제팩 목록")
        if not isinstance(entries, list):
            fail(f"packs/index.json은 목록(배열)이어야 합니다: {index_path}")
        packs: list[dict[str, Any]] = []
        listed_files: set[str] = set()
        for entry in entries:
            if not isinstance(entry, dict) or "id" not in entry:
                fail(f"packs/index.json 항목에 id가 없습니다: {entry!r}")
            file_name = entry.get("file") or f"{entry['id']}.json"
            source = packs_dir / file_name
            if not source.is_file():
                fail(f"문제팩 파일이 없습니다: {source}")
            questions = load_json(source, "문제팩 파일")
            if not isinstance(questions, list) or not questions:
                fail(f"문제팩 문제가 비어 있습니다: {source}")
            listed_files.add(file_name)
            packs.append(
                {
                    "id": entry["id"],
                    "titles": entry.get("titles", {}),
                    "emoji": entry.get("emoji", "🧩"),
                    "colorHex": entry.get("colorHex", "#6C63FF"),
                    "access": entry.get("access", "free"),
                    "path": f"packs/{file_name}",
                    "sha256": sha256_of(source),
                }
            )
        for path in sorted(packs_dir.glob("*.json")):
            if path.name != "index.json" and path.name not in listed_files:
                warn(
                    "packs/index.json에 없는 팩 파일이라 manifest에 넣지 않습니다: "
                    f"{path.relative_to(patch_dir)}"
                )
        return packs

    # index.json이 없을 때: 이미 manifest에 실린 팩은 파일 내용이 바뀌었는지만 반영
    packs = []
    for entry in (existing or {}).get("packs", []):
        if not isinstance(entry, dict) or "path" not in entry:
            continue
        source = patch_dir / entry["path"]
        if not source.is_file():
            warn(f"manifest에 있던 팩 파일이 사라져 항목을 뺍니다: {entry['path']}")
            continue
        updated = dict(entry)
        updated["sha256"] = sha256_of(source)
        packs.append(updated)
    return packs


def normalize_packs(packs: Any) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    if not isinstance(packs, list):
        return normalized
    for entry in packs:
        if not isinstance(entry, dict):
            continue
        normalized.append(
            {
                "id": entry.get("id"),
                "titles": entry.get("titles", {}),
                "emoji": entry.get("emoji", "🧩"),
                "colorHex": entry.get("colorHex", "#6C63FF"),
                "access": entry.get("access", "free"),
                "path": entry.get("path"),
                "sha256": entry.get("sha256"),
            }
        )
    return normalized


def normalize_files(files: Any) -> dict[str, dict[str, Any]]:
    normalized: dict[str, dict[str, Any]] = {}
    if not isinstance(files, dict):
        return normalized
    for key, value in files.items():
        if not isinstance(key, str) or not isinstance(value, dict):
            continue
        normalized[key] = {
            "path": value.get("path"),
            "sha256": value.get("sha256"),
        }
    return normalized


def body_of(manifest: dict[str, Any]) -> dict[str, Any]:
    return {
        "quizzes": normalize_files(manifest.get("quizzes")),
        "images": normalize_files(manifest.get("images")),
        "packs": normalize_packs(manifest.get("packs")),
    }


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="글로빙고 패치 manifest 자동 갱신")
    parser.add_argument(
        "--patch-dir",
        default="globingo/patch",
        help="패치 폴더 (기본: globingo/patch)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="manifest.json을 쓰지 않고 바뀔 내용만 확인",
    )
    args = parser.parse_args()

    patch_dir = Path(args.patch_dir)
    manifest_path = patch_dir / "manifest.json"
    if not patch_dir.is_dir():
        fail(f"패치 폴더가 없습니다: {patch_dir}")

    existing: dict[str, Any] | None = None
    if manifest_path.is_file():
        raw = load_json(manifest_path, "manifest")
        if not isinstance(raw, dict):
            fail(f"manifest.json이 객체 형식이 아닙니다: {manifest_path}")
        existing = raw
    else:
        warn(f"manifest.json이 없어 새로 만듭니다: {manifest_path}")

    new_body = {
        "quizzes": collect_quizzes(patch_dir),
        "images": collect_images(patch_dir),
        "packs": collect_packs(patch_dir, existing),
    }

    if existing is not None and canonical(body_of(existing)) == canonical(new_body):
        print("패치 내용에 변화가 없습니다. manifest.json을 그대로 둡니다.")
        set_output("changed", "false")
        return

    try:
        current_version = int(existing.get("version", 0)) if existing else 0
    except (TypeError, ValueError):
        fail("manifest.json의 version이 정수가 아닙니다.")

    version = current_version + 1
    manifest: dict[str, Any] = {"version": version, "updatedAt": utc_now_iso()}
    if existing and isinstance(existing.get("effectiveFrom"), str):
        manifest["effectiveFrom"] = existing["effectiveFrom"]
    manifest.update(new_body)

    text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    if args.dry_run:
        print(f"[dry-run] manifest v{version}로 갱신될 예정입니다.")
    else:
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(text, encoding="utf-8")
        print(f"manifest.json 갱신 완료: v{current_version} → v{version}")

    print(
        "  문제 {q}개 · 이미지 {i}개 · 문제팩 {p}개".format(
            q=len(new_body["quizzes"]),
            i=len(new_body["images"]),
            p=len(new_body["packs"]),
        )
    )
    set_output("changed", "true")
    set_output("version", str(version))


if __name__ == "__main__":
    main()
