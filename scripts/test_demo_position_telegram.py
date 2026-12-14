"""demo_position_telegram 순수 비교. 네트워크·환경 파일은 쓰지 않는다."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import demo_position_telegram as tg


class DemoPositionTelegramTest(unittest.TestCase):
    def test_mark_only_is_not_an_update(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts").mkdir()
            (root / ".env.local").write_text(
                "TELEGRAM_BOT_TOKEN=token\nTELEGRAM_CHAT_ID=1\n",
                encoding="utf-8",
            )
            pos = {
                "id": "p1",
                "symbol": "ETHUSDT",
                "side": "LONG",
                "status": "OPEN",
                "qty": 1.5,
                "entry": 3000,
                "sl": 2900,
                "tp": 3200,
                "mark": 3010,
            }
            sent: list[str] = []
            first = tg.sync_book(
                "eth-paper",
                [pos],
                venue_ko="ETH 내부 PAPER",
                root=root,
                send=lambda text: sent.append(text) or True,
            )
            self.assertEqual(first, [])
            self.assertEqual(sent, [])
            pos2 = dict(pos, mark=3500, upnl=99)
            second = tg.sync_book(
                "eth-paper",
                [pos2],
                venue_ko="ETH 내부 PAPER",
                root=root,
                send=lambda text: sent.append(text) or True,
            )
            self.assertEqual(second, [])
            self.assertEqual(sent, [])

    def test_open_update_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            messages: list[str] = []

            def send(text: str) -> bool:
                messages.append(text)
                return True

            base = {
                "id": "p1",
                "symbol": "BTCUSDT",
                "side": "SHORT",
                "qty": 0.2,
                "entry": 100,
                "sl": 110,
                "tp": 90,
            }
            self.assertEqual(
                tg.sync_book("bitget-demo", [base], venue_ko="Bitget Demo", root=root, send=send),
                [],
            )
            opened = tg.sync_book(
                "bitget-demo",
                [],
                venue_ko="Bitget Demo",
                root=root,
                send=send,
            )
            self.assertEqual(opened, ["close:p1"])
            self.assertIn("청산", messages[-1])
            self.assertIn("실주문 아님", messages[-1])
            messages.clear()
            self.assertEqual(
                tg.sync_book("bitget-demo", [], venue_ko="Bitget Demo", root=root, send=send),
                [],
            )
            opened = tg.sync_book(
                "bitget-demo",
                [base],
                venue_ko="Bitget Demo",
                root=root,
                send=send,
            )
            self.assertEqual(opened, ["open:p1"])
            self.assertIn("진입", messages[-1])
            updated = dict(base, qty=0.1, tp=95)
            upd = tg.sync_book(
                "bitget-demo",
                [updated],
                venue_ko="Bitget Demo",
                root=root,
                send=send,
            )
            self.assertEqual(upd, ["update:p1"])
            self.assertIn("갱신", messages[-1])
            self.assertIn("수량", messages[-1])

    def test_failed_send_retries_next_sync(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            base = {"id": "a", "symbol": "ETHUSDT", "side": "LONG", "qty": 1, "entry": 10, "sl": 9, "tp": 12}
            tg.sync_book("eth-paper", [], venue_ko="ETH 내부 PAPER", root=root, send=lambda _t: True)
            fail = tg.sync_book(
                "eth-paper",
                [base],
                venue_ko="ETH 내부 PAPER",
                root=root,
                send=lambda _t: False,
            )
            self.assertEqual(fail, [])
            ok = tg.sync_book(
                "eth-paper",
                [base],
                venue_ko="ETH 내부 PAPER",
                root=root,
                send=lambda _t: True,
            )
            self.assertEqual(ok, ["open:a"])


if __name__ == "__main__":
    unittest.main()
