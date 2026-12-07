# Termoplan

Tygodniowe harmonogramy ogrzewania dla Home Assistant, ustawiane na wykresie, z podglądem całego
domu: planu i tego, kiedy ogrzewanie faktycznie działało.

**Stan: w trakcie tworzenia, jeszcze nie do użytku.** [English version](README.md).

- Integracja przechowuje harmonogramy i ustawia je na encjach `climate` (głowice termostatyczne,
  podłogówka…). Pomieszczenia definiuje się w `configuration.yaml`.
- Karta edytora harmonogramu: przeciąganie punktów na wykresie albo wpisanie dokładnej godziny.
- Karta przeglądu: wszystkie pomieszczenia na jednej osi czasu, plan obok rzeczywistego grzania.

## Rozwój
Wymagania: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # instalacja zależności Pythona i frontendu
make check   # lint, typy, testy, budowanie
make dev     # lokalny Home Assistant pod http://localhost:18123 (dev / dev)
```
