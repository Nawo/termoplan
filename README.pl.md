# Termoplan

Tygodniowe harmonogramy ogrzewania dla Home Assistant, ustawiane na wykresie, z podglądem całego
domu: planu i tego, kiedy ogrzewanie faktycznie działało.

**Stan: w trakcie tworzenia, jeszcze nie do użytku.** [English version](README.md).

- Integracja przechowuje harmonogramy i ustawia je na encjach `climate` (głowice termostatyczne,
  podłogówka…). Pomieszczenia ustawia się w interfejsie, z propozycją na podstawie obszarów.
- Karta edytora harmonogramu: przeciąganie punktów na wykresie albo wpisanie dokładnej godziny.
- Karta przeglądu: wszystkie pomieszczenia na jednej osi czasu, plan obok rzeczywistego grzania.

## Konfiguracja
Ustawienia → Urządzenia oraz usługi → **Dodaj integrację** → **Termoplan**. Termoplan proponuje
pomieszczenie dla każdego obszaru, w którym są encje `climate` (termostat bez obszaru staje się
osobnym pomieszczeniem), razem z czujnikiem temperatury z obszaru, jeśli taki jest; zaznacz
wybrane. Bez YAML i bez restartu.

Późniejsze zmiany są pod **Konfiguruj** na stronie integracji i działają od razu:
- **Edytuj pomieszczenie**: nazwa, termostaty (jedna lub więcej encji `climate`; każda należy do
  jednego pomieszczenia), czujnik temperatury w pomieszczeniu (opcjonalnie; bez niego odczyt
  pierwszego termostatu), wskaźnik grzania (opcjonalnie, dla urządzeń bez `hvac_action`) i kolor.
- **Dodaj pomieszczenie**, **Usuń pomieszczenia**, **Wykryj nowe z obszarów** (termostaty, które
  nie są jeszcze w żadnym pomieszczeniu).
- **Ustawienia ogólne**: tylko obserwacja (włączona; ta wersja nigdy nie wysyła poleceń do
  urządzeń), kto może edytować harmonogramy (wszyscy albo administratorzy) i opcjonalny czujnik
  temperatury zewnętrznej.

Harmonogramy edytuje się w kartach i zapisuje w Home Assistant. Usunięte pomieszczenie zachowuje
harmonogram przez 30 dni, więc wraca, gdy dodasz je ponownie.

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
