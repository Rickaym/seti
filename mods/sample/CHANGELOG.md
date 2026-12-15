# Changelog

## 1.4.0

`GET /tunes` reads what plays on a made-up service through a sign-in Seti holds for the user
(`oauth.read`), for tests. Needs mod API 1.49.

## 1.3.0

`GET /agenda` reads a day of the calendar through the user's own sign-in (`mcp.read`), and
`POST /mine`, marked `userOnly`, counts the user's own visits. It is security-sensitive, so only
the user turns it on or changes it. Needs mod API 1.47.

## 1.2.0

A sidebar card above the EA, which its `card` setting turns on for tests. Needs mod API 1.45.

## 1.1.0

`POST /count` names the `count` command, which the EA runs. Needs mod API 1.25.

## 1.0.0

The first version, bundled with Seti.
