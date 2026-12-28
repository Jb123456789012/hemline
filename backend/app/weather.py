"""Open-Meteo forecast and city search. Free, with no API key."""
from __future__ import annotations

import time
from datetime import date, timedelta
from typing import Any

import httpx

from .language import t

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
HISTORY_URL = "https://archive-api.open-meteo.com/v1/archive"
GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
CACHE_SECONDS = 600
FORECAST_DAYS = 16  # as far ahead as the service goes

_cache: dict[tuple[float, float, str], tuple[float, dict[str, Any]]] = {}
_days_cache: dict[tuple[float, float, str], tuple[float, list[dict[str, Any]]]] = {}

_CONDITIONS: tuple[tuple[range, str, str], ...] = (
    (range(0, 1), "Clear", "sun"),
    (range(1, 3), "Partly cloudy", "cloud-sun"),
    (range(3, 4), "Overcast", "cloud"),
    (range(45, 49), "Fog", "fog"),
    (range(51, 58), "Drizzle", "rain"),
    (range(61, 68), "Rain", "rain"),
    (range(71, 78), "Snow", "snow"),
    (range(80, 83), "Rain showers", "rain"),
    (range(85, 87), "Snow showers", "snow"),
    (range(95, 100), "Thunderstorm", "storm"),
)


class WeatherError(RuntimeError):
    pass


def describe(code: int) -> tuple[str, str]:
    return next(((text, icon) for codes, text, icon in _CONDITIONS if code in codes), ("Mixed", "cloud"))


async def _get(client: httpx.AsyncClient, url: str, params: dict[str, Any]) -> dict[str, Any]:
    try:
        response = await client.get(url, params=params, timeout=12)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise WeatherError(t("The weather service can't be reached right now.")) from exc


async def current(client: httpx.AsyncClient, lat: float, lon: float, place: str, unit: str) -> dict[str, Any]:
    key = (round(lat, 3), round(lon, 3), unit)
    cached = _cache.get(key)
    if cached and time.monotonic() - cached[0] < CACHE_SECONDS:
        return {**cached[1], "location": place}
    fahrenheit = unit == "F"
    body = await _get(
        client,
        FORECAST_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "current": "temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day",
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
            "temperature_unit": "fahrenheit" if fahrenheit else "celsius",
            "wind_speed_unit": "mph" if fahrenheit else "kmh",
            "precipitation_unit": "inch" if fahrenheit else "mm",
            "timezone": "auto",
            "forecast_days": 1,
        },
    )
    try:
        now, day = body["current"], body["daily"]
        condition, icon = describe(int(now["weather_code"]))
        snapshot = {
            "location": place,
            "tempUnit": unit,
            "temperature": round(now["temperature_2m"]),
            "feelsLike": round(now["apparent_temperature"]),
            "high": round(day["temperature_2m_max"][0]),
            "low": round(day["temperature_2m_min"][0]),
            "condition": condition,
            "icon": icon,
            "isDay": bool(now["is_day"]),
            "precipitation": now["precipitation"],
            "precipitationUnit": "in" if fahrenheit else "mm",
            "precipitationChance": day["precipitation_probability_max"][0] or 0,
            "windSpeed": round(now["wind_speed_10m"]),
            "windUnit": "mph" if fahrenheit else "km/h",
        }
    except (KeyError, IndexError, TypeError) as exc:
        raise WeatherError(t("The weather service sent an unexpected reply.")) from exc
    _cache[key] = (time.monotonic(), snapshot)
    return snapshot


def _read_days(body: dict[str, Any], unit: str, usual: bool) -> list[dict[str, Any]]:
    daily = body["daily"]
    chances = daily.get("precipitation_probability_max") or [None] * len(daily["time"])
    days = []
    for day, code, high, low, chance in zip(
        daily["time"], daily["weather_code"], daily["temperature_2m_max"], daily["temperature_2m_min"], chances, strict=True
    ):
        if high is None or low is None or code is None:
            continue
        condition, icon = describe(int(code))
        days.append(
            {
                "day": day,
                "tempUnit": unit,
                "high": round(high),
                "low": round(low),
                "condition": condition,
                "icon": icon,
                "precipitationChance": chance,
                "usual": usual,
            }
        )
    return days


async def coming_days(client: httpx.AsyncClient, lat: float, lon: float, unit: str) -> list[dict[str, Any]]:
    """The forecast for today and the next two weeks, one entry for each day."""
    key = (round(lat, 3), round(lon, 3), unit)
    cached = _days_cache.get(key)
    if cached and time.monotonic() - cached[0] < CACHE_SECONDS:
        return cached[1]
    body = await _get(
        client,
        FORECAST_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
            "temperature_unit": "fahrenheit" if unit == "F" else "celsius",
            "timezone": "auto",
            "forecast_days": FORECAST_DAYS,
        },
    )
    try:
        days = _read_days(body, unit, usual=False)
    except (KeyError, TypeError, ValueError) as exc:
        raise WeatherError(t("The weather service sent an unexpected reply.")) from exc
    _days_cache[key] = (time.monotonic(), days)
    return days


async def on_day(client: httpx.AsyncClient, lat: float, lon: float, unit: str, day: date) -> dict[str, Any] | None:
    """What a recent day was like. The forecast service still knows the last three months."""
    body = await _get(
        client,
        FORECAST_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "daily": "weather_code,temperature_2m_max,temperature_2m_min",
            "temperature_unit": "fahrenheit" if unit == "F" else "celsius",
            "timezone": "auto",
            "start_date": day.isoformat(),
            "end_date": day.isoformat(),
        },
    )
    try:
        days = _read_days(body, unit, usual=False)
    except (KeyError, TypeError, ValueError) as exc:
        raise WeatherError(t("The weather service sent an unexpected reply.")) from exc
    return next((d for d in days if d["day"] == day.isoformat()), None)


def _a_year_before(day: date) -> date:
    try:
        return day.replace(year=day.year - 1)
    except ValueError:  # 29 February
        return day.replace(year=day.year - 1, day=28)


async def _same_days_last_year(
    client: httpx.AsyncClient, lat: float, lon: float, unit: str, start: date, end: date
) -> list[dict[str, Any]]:
    first = _a_year_before(start)
    while first + (end - start) >= date.today() - timedelta(days=6):  # the archive runs a few days behind
        first = _a_year_before(first)
    body = await _get(
        client,
        HISTORY_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "start_date": first.isoformat(),
            "end_date": (first + (end - start)).isoformat(),
            "daily": "weather_code,temperature_2m_max,temperature_2m_min",
            "temperature_unit": "fahrenheit" if unit == "F" else "celsius",
            "timezone": "auto",
        },
    )
    try:
        days = _read_days(body, unit, usual=True)
    except (KeyError, TypeError, ValueError) as exc:
        raise WeatherError(t("The weather service sent an unexpected reply.")) from exc
    for entry in days:
        entry["day"] = (start + (date.fromisoformat(entry["day"]) - first)).isoformat()
    return days


async def for_dates(
    client: httpx.AsyncClient, lat: float, lon: float, unit: str, start: date, end: date
) -> list[dict[str, Any]]:
    """The forecast where there is one, and what the same dates were like last year after that."""
    wanted = {(start + timedelta(days=n)).isoformat() for n in range((end - start).days + 1)}
    days = [d for d in await coming_days(client, lat, lon, unit) if d["day"] in wanted]
    missing = sorted(wanted - {d["day"] for d in days})
    if missing:
        days += await _same_days_last_year(
            client, lat, lon, unit, date.fromisoformat(missing[0]), date.fromisoformat(missing[-1])
        )
    return sorted(days, key=lambda d: d["day"])


async def search_places(client: httpx.AsyncClient, query: str) -> list[dict[str, Any]]:
    body = await _get(client, GEOCODE_URL, {"name": query, "count": 8, "language": "en", "format": "json"})
    return [
        {
            "name": ", ".join(p for p in (r["name"], r.get("admin1"), r.get("country")) if p),
            "lat": r["latitude"],
            "lon": r["longitude"],
        }
        for r in body.get("results") or []
    ]
