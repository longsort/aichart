"""모의·데모 포지션이 진입·갱신·청산될 때만 기존 텔레그램 설정으로 알림.

토큰·챗 ID·봇 설정 파일은 읽기만 한다. 이 모듈은 환경 파일을 만들거나 고치지 않는다.
실주문 경로는 알리지 않는다.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path

EVENT_KO = {
    "open": "진입",
    "update": "갱신",
    "close": "청산",
}

_COMPARE = ("qty", "entry", "sl", "tp")


def repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in [here.parent, *here.parents]:
        if (parent / "scripts" / "demo_position_telegram.py").is_file() and (parent / "package.json").is_file():
            return parent
    return here.parent.parent


def _sanitize(value: str | None) -> str:
    return str(value or "").strip().strip('"').strip("'")


def _parse_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return out
    for line in text.splitlines():
        raw = line.strip()
        if not raw or raw.startswith("#") or "=" not in raw:
            continue
        key, val = raw.split("=", 1)
        out[key.strip()] = _sanitize(val)
    return out


def load_telegram_settings(root: Path | None = None) -> tuple[str, str]:
    """이미 있는 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID. 프로세스 환경이 우선."""
    token = _sanitize(os.environ.get("TELEGRAM_BOT_TOKEN"))
    chat = _sanitize(os.environ.get("TELEGRAM_CHAT_ID"))
    if token and chat:
        return token, chat
    base = root or repo_root()
    for name in (".env.local", ".env", ".env.production"):
        found = _parse_env_file(base / name)
        file_token = found.get("TELEGRAM_BOT_TOKEN") or ""
        file_chat = found.get("TELEGRAM_CHAT_ID") or ""
        if file_token and file_chat:
            return file_token, file_chat
    return token, chat


def _num(value: object) -> float | None:
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num != num:
        return None
    return round(num, 8)


def _fmt(value: float | None) -> str:
    if value is None:
        return "—"
    text = f"{value:.8f}".rstrip("0").rstrip(".")
    return text or "0"


def normalize_position(row: object) -> dict | None:
    if not isinstance(row, dict):
        return None
    status = str(row.get("status") or "OPEN").upper()
    if status not in ("OPEN", ""):
        return None
    side = str(row.get("side") or "").upper()
    if side not in ("LONG", "SHORT"):
        return None
    symbol = str(row.get("symbol") or "").upper() or "—"
    pid = str(row.get("id") or row.get("signal_id") or "").strip()
    key = pid or f"{symbol}|{side}"
    if not key or key.endswith("|"):
        return None
    tf = str(row.get("tf") or row.get("timeframe") or "").strip() or None
    return {
        "key": key,
        "symbol": symbol,
        "side": side,
        "qty": _num(row.get("qty")),
        "entry": _num(row.get("entry") or row.get("entryPrice")),
        "sl": _num(row.get("sl") or row.get("stop")),
        "tp": _num(row.get("tp") or row.get("target")),
        "tf": tf,
    }


def position_map(rows: list) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for row in rows or []:
        item = normalize_position(row)
        if item:
            out[item["key"]] = item
    return out


def _same(prev: dict, row: dict) -> bool:
    return all(prev.get(k) == row.get(k) for k in _COMPARE)


def _change_line(prev: dict, row: dict) -> str:
    labels = (("qty", "수량"), ("entry", "진입가"), ("sl", "손절"), ("tp", "익절"))
    bits = [
        f"{label} {_fmt(prev.get(key))}→{_fmt(row.get(key))}"
        for key, label in labels
        if prev.get(key) != row.get(key)
    ]
    return " · ".join(bits)


def format_progress_message(event: str, row: dict, *, venue_ko: str, prev: dict | None = None) -> str:
    side_ko = "롱" if row.get("side") == "LONG" else "숏"
    lines = [
        f"모의매매 포지션 {EVENT_KO.get(event, event)}",
        f"{row.get('symbol')} {side_ko}",
    ]
    if venue_ko:
        lines.append(f"장부 {venue_ko}")
    if row.get("tf"):
        lines.append(f"주기 {row['tf']}")
    if event == "update" and prev:
        changed = _change_line(prev, row)
        if changed:
            lines.append(changed)
    else:
        lines.append(f"진입가 {_fmt(row.get('entry'))}")
        lines.append(f"수량 {_fmt(row.get('qty'))}")
        lines.append(f"손절 {_fmt(row.get('sl'))}")
        lines.append(f"익절 {_fmt(row.get('tp'))}")
    lines.append("실주문 아님 · 모의")
    return "\n".join(lines)


def send_telegram_text(text: str, *, token: str, chat_id: str, timeout: float = 8.0) -> bool:
    if not token or not chat_id or not text:
        return False
    payload = json.dumps(
        {"chat_id": chat_id, "text": text[:3500], "disable_web_page_preview": True}
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
            return bool(body.get("ok"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return False


def _snap_path(root: Path | None = None) -> Path:
    path = (root or repo_root()) / "data" / "demo-position-telegram-snap.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _load_snap(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _save_snap(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def sync_book(
    book: str,
    positions: list,
    *,
    venue_ko: str,
    root: Path | None = None,
    send=None,
) -> list[str]:
    """열린 포지션 스냅샷과 비교해 진입·갱신·청산만 알린다.

    장부 키가 처음이면 기준선만 저장하고 보내지 않는다.
    시세(마크)만 바뀐 경우는 갱신이 아니다.
    """
    base = root or repo_root()
    path = _snap_path(base)
    current = position_map(positions)
    state = _load_snap(path)
    books = state.get("books")
    if not isinstance(books, dict):
        books = {}
    previous = books.get(book)
    if not isinstance(previous, dict):
        books[book] = current
        state["books"] = books
        _save_snap(path, state)
        return []

    token, chat = load_telegram_settings(base)
    sender = send or (lambda text: send_telegram_text(text, token=token, chat_id=chat))
    sent: list[str] = []
    nxt: dict[str, dict] = {}

    for key, row in current.items():
        prev = previous.get(key) if isinstance(previous.get(key), dict) else None
        if prev is None:
            text = format_progress_message("open", row, venue_ko=venue_ko)
            if sender(text):
                nxt[key] = row
                sent.append(f"open:{key}")
            continue
        if _same(prev, row):
            nxt[key] = row
            continue
        text = format_progress_message("update", row, venue_ko=venue_ko, prev=prev)
        if sender(text):
            nxt[key] = row
            sent.append(f"update:{key}")
        else:
            nxt[key] = prev

    for key, prev in previous.items():
        if key in current or not isinstance(prev, dict):
            continue
        text = format_progress_message("close", prev, venue_ko=venue_ko)
        if sender(text):
            sent.append(f"close:{key}")
        else:
            nxt[key] = prev

    books[book] = nxt
    state["books"] = books
    _save_snap(path, state)
    return sent


def main() -> int:
    token, chat = load_telegram_settings()
    print("telegram_configured" if token and chat else "telegram_missing")
    return 0 if token and chat else 1


if __name__ == "__main__":
    raise SystemExit(main())
