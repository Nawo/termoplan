# Termoplan

Tygodniowe harmonogramy ogrzewania dla Home Assistant, ustawiane na wykresie, z podglądem całego
domu: planu i tego, kiedy ogrzewanie faktycznie działało.

**Stan: w trakcie tworzenia, jeszcze nie do użytku.** [English version](README.md).

- Integracja przechowuje harmonogramy i ustawia je na encjach `climate` (głowice termostatyczne,
  podłogówka…). Pomieszczenia definiuje się w `configuration.yaml`.
- Karta edytora harmonogramu: przeciąganie punktów na wykresie albo wpisanie dokładnej godziny.
- Karta przeglądu: wszystkie pomieszczenia na jednej osi czasu, plan obok rzeczywistego grzania.

## Konfiguracja
Pomieszczenia definiuje się w `configuration.yaml`. Po pierwszym restarcie zmiany wczytuje akcja
**Termoplan: Wczytaj ponownie** (`termoplan.reload`, tylko administratorzy), bez restartu. Jeśli
nowy YAML jest błędny, dalej działa poprzednia konfiguracja, a zgłoszenie naprawy opisuje błąd.

```yaml
termoplan:
  observation_only: true      # domyślnie; ta wersja nigdy nie wysyła poleceń do urządzeń
  edit_permission: all_users  # albo: admins
  outdoor_temperature: sensor.temperatura_zewnetrzna   # opcjonalnie
  rooms:
    salon:                    # klucz: małe litery, cyfry, podkreślenia; nie zmieniaj go
      name: Salon
      climate:                # jedna lub więcej encji climate; każda należy do jednego pokoju
        - climate.salon_glowica_1
        - climate.salon_glowica_2
      temperature: sensor.salon_temperatura    # opcjonalnie: czujnik w pokoju
      heating: binary_sensor.salon_grzeje      # opcjonalnie: dla urządzeń bez hvac_action
      color: orange           # opcjonalnie: red, pink, purple, indigo, blue, cyan, teal, green,
                              # lime, amber, orange, brown, grey albo #rrggbb
```

Harmonogramy edytuje się w kartach i zapisuje w Home Assistant, nie w YAML. Usunięty pokój
zachowuje harmonogram przez 30 dni, więc literówka w kluczu go nie kasuje.

Każdy pokój dostaje urządzenie z encjami: temperatura wg planu, następna temperatura, następna
zmiana, ręczna zmiana i przełącznik sterowania (zapisywany, bez skutku, dopóki Termoplan tylko
obserwuje). Dziennik zdarzeń (`termoplan/events`) zapisuje ręczne zmiany nastaw i to, co Termoplan
by wysłał; diagnostyka zawiera wszystko, czego trzeba do analizy pokoju.

## Karta harmonogramu
Kartę dodasz w edytorze pulpitu („Termoplan: harmonogram ogrzewania”) albo w YAML:

```yaml
type: custom:termoplan-schedule-card
title: Harmonogram ogrzewania   # opcjonalnie
rooms: [salon, sypialnia]       # opcjonalnie: które pomieszczenia i w jakiej kolejności (domyślnie wszystkie)
default_room: salon             # opcjonalnie
snap_minutes: 5                 # krok przeciągania: 1, 5, 10, 15 lub 30
temp_step: 0.5                  # krok temperatury: 0.1, 0.5 lub 1
```

Punkty przeciągasz na wykresie (domyślnie co 5 minut i co pół stopnia), dwuklik dodaje punkt,
zaznaczony punkt przesuwasz strzałkami i usuwasz klawiszem Delete, a dokładną godzinę wpisujesz w
liście; na telefonie najwygodniejsza jest lista z przyciskami − i +. Zmiany zapisują się same. Jeśli
ktoś w tym samym czasie zmieni ten sam dzień w innym miejscu, karta zapyta, którą wersję zostawić.
Aktualizacja kart wymaga tylko odświeżenia przeglądarki.

## Karta przeglądu
```yaml
type: custom:termoplan-overview-card
title: Ogrzewanie         # opcjonalnie
rooms: [salon, sypialnia] # opcjonalnie
default_view: house       # house | rooms
house_chart: lines        # lines | heatmap
history_range: 24h        # 24h | 3d | 7d
```

„Cały dom” pokazuje aktualną temperaturę i plan każdego pomieszczenia oraz jeden dzień (z
ostatniego tygodnia, dziś albo jutro): zadane i grzanie wszystkich pomieszczeń na jednej osi czasu,
jako linie albo mapę ciepła. „Pomieszczenia” pokazują jedno pomieszczenie w zakresie 24 h, 3 lub 7
dni: temperaturę zmierzoną, faktyczną nastawę urządzenia, plan, grzanie, ręczne zmiany i statystyki.
Historia pochodzi z recordera.

## Rozwój
Wymagania: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # instalacja zależności Pythona i frontendu
make check   # lint, typy, testy, budowanie
make dev     # lokalny Home Assistant pod http://localhost:18123 (dev / dev)
```
