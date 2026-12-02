"""Read-only local market data from an already signed-in MT5 terminal."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit

import MetaTrader5 as mt5


class BridgeError(Exception):
    pass


def read_rates(symbol, timeframe, count, offset):
    quotes = mt5.copy_rates_from_pos(symbol, timeframe, 0, count)
    if quotes is None or len(quotes) == 0:
        raise BridgeError(f"No bars for {symbol}: {mt5.last_error()}")
    return [
        {"t": int(bar["time"]) * 1000 - offset, **{
            key: float(bar[key]) for key in ("open", "high", "low", "close")
        }}
        for bar in quotes
    ]


def market(symbol, oil_symbol, offset):
    def series(name):
        return {
            "quarter": read_rates(name, mt5.TIMEFRAME_M15, 5000, offset),
            "hour": read_rates(name, mt5.TIMEFRAME_H1, 1500, offset),
            "fourHours": read_rates(name, mt5.TIMEFRAME_H4, 400, offset),
        }

    gold = series(symbol)
    try:
        gold["day"] = read_rates(symbol, mt5.TIMEFRAME_D1, 150, offset)
    except BridgeError:
        gold["day"] = []
    oil = None
    if oil_symbol:
        try:
            oil = series(oil_symbol)
        except BridgeError:
            pass
    return {"symbol": symbol, "gold": gold, "oilSymbol": oil_symbol, "oil": oil,
            "tickTime": read_tick_time(symbol, offset)}


def minute_chart(symbol, oil_symbol, offset):
    gold = read_rates(symbol, mt5.TIMEFRAME_M1, 480, offset)
    oil = []
    if oil_symbol:
        try:
            oil = read_rates(oil_symbol, mt5.TIMEFRAME_M1, 480, offset)
        except BridgeError:
            pass
    info = mt5.symbol_info(symbol)
    contract = {
        "size": getattr(info, "trade_contract_size", 0),
        "currency": getattr(info, "currency_profit", ""),
        "min": getattr(info, "volume_min", 0),
        "max": getattr(info, "volume_max", 0),
        "step": getattr(info, "volume_step", 0),
    }
    return {"symbol": symbol, "gold": gold, "oil": oil, "contract": contract,
            "tickTime": read_tick_time(symbol, offset)}


def read_tick_time(symbol, offset):
    tick = mt5.symbol_info_tick(symbol)
    if tick is None:
        raise BridgeError(f"No ticks for {symbol}: {mt5.last_error()}")
    return int(tick.time_msc or tick.time * 1000) - offset


def current_bar(symbol, offset):
    bar = read_rates(symbol, mt5.TIMEFRAME_M1, 1, offset)[0]
    return {"bar": bar, "tickTime": read_tick_time(symbol, offset)}


def handler_for(symbol, oil_symbol, offset):
    routes = {
        "/market": lambda: market(symbol, oil_symbol, offset),
        "/minute": lambda: minute_chart(symbol, oil_symbol, offset),
        "/current": lambda: current_bar(symbol, offset),
    }

    class Handler(BaseHTTPRequestHandler):
        timeout = 8

        def do_GET(self):
            if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
                self.send_json(400, {"error": "Loopback host required"})
                return
            route = routes.get(urlsplit(self.path).path)
            if route is None:
                self.send_json(404, {"error": "Unknown endpoint"})
                return
            info = mt5.terminal_info()
            if info is None or not info.connected:
                self.send_json(503, {"error": "MT5 terminal is disconnected"})
                return
            try:
                payload = route()
            except BridgeError as error:
                self.send_json(503, {"error": str(error)})
                return
            self.send_json(200, payload)

        def send_json(self, status, payload):
            content = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            try:
                self.wfile.write(content)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def log_message(self, fmt, *args):
            pass

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--symbol", default="XAUUSD", help="Exact gold symbol in MT5 Market Watch")
    parser.add_argument("--oil-symbol", help="Optional exact WTI symbol in MT5 Market Watch")
    parser.add_argument("--terminal", help="Full path to terminal64.exe when multiple terminals are installed")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--server-offset-minutes", type=int, default=0,
                        help="Minutes to subtract if MT5 encodes broker wall time as UTC")
    options = parser.parse_args()
    if not -840 <= options.server_offset_minutes <= 840:
        parser.error("--server-offset-minutes must be between -840 and 840")
    offset = options.server_offset_minutes * 60_000
    args = [options.terminal] if options.terminal else []
    if not mt5.initialize(*args, timeout=10000):
        parser.exit(1, f"Could not connect to MT5: {mt5.last_error()}\n")
    try:
        info = mt5.terminal_info()
        if info is None or not info.connected:
            parser.exit(1, "Open MT5 and sign in to your broker account first.\n")
        for name in (options.symbol, options.oil_symbol):
            if name:
                instrument = mt5.symbol_info(name)
                if instrument is None or not instrument.select:
                    parser.exit(1, f"Use the exact symbol in MT5 Market Watch: {name}\n")
        with HTTPServer(("127.0.0.1", options.port), handler_for(options.symbol, options.oil_symbol, offset)) as server:
            account = mt5.account_info()
            server_name = account.server if account else "MT5"
            print(f"Reading {options.symbol} from {server_name} on http://127.0.0.1:{options.port}", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
