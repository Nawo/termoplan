# Termoplan

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="custom_components/termoplan/brand/dark_logo@2x.png">
  <img alt="Termoplan" src="custom_components/termoplan/brand/logo@2x.png" height="72">
</picture>

Tygodniowe harmonogramy ogrzewania dla Home Assistant, ustawiane na wykresie, z podglądem całego
domu: planu i tego, kiedy ogrzewanie faktycznie działało.

[English version](README.md).

- Integracja przechowuje harmonogramy i ustawia je na encjach `climate` (głowice termostatyczne,
  podłogówka…). Pomieszczenia ustawia się w interfejsie, z propozycją na podstawie obszarów.
- Karta edytora harmonogramu: przeciąganie punktów na wykresie albo wpisanie dokładnej godziny.
- Karta przeglądu: wszystkie pomieszczenia na jednej osi czasu, plan obok rzeczywistego grzania.

![Karta przeglądu: jeden dzień wybranych pomieszczeń, liczby dnia i zdarzenia](docs/images/overview-house.png)

<sub>Zrzuty ekranu pokazują polski interfejs; karty mówią językiem Home Assistant.</sub>

## Instalacja
[![Otwórz to repozytorium w Marketplace swojego Home Assistant.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=Nawo&repository=termoplan&category=integration)

Zainstaluj **Termoplan** z Marketplace (HACS) i raz zrestartuj Home Assistant. Karty są częścią
integracji: nie trzeba dodawać osobnego zasobu pulpitu, a nowa wersja kart działa po odświeżeniu
przeglądarki.

<!-- ha-marketplace:exclude-start -->
Jeśli wyszukiwarka Marketplace jeszcze nie zna Termoplanu, dodaj go jako własne repozytorium:
Marketplace → ⋮ → **Własne repozytoria** → `https://github.com/Nawo/termoplan`, typ **Integracja**.
<!-- ha-marketplace:exclude-end -->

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
- **Ustawienia ogólne**: tylko obserwacja (domyślnie wyłączona; gdy włączona, Termoplan nic nie
  wysyła do urządzeń), kto może edytować harmonogramy (wszyscy albo administratorzy) i opcjonalny czujnik
  temperatury zewnętrznej.

Harmonogramy edytuje się w kartach i zapisuje w Home Assistant. Usunięte pomieszczenie zachowuje
harmonogram przez 30 dni, więc wraca, gdy dodasz je ponownie.

Każdy pokój dostaje urządzenie z encjami: temperatura wg planu, następna temperatura, następna
zmiana, ręczna zmiana, przełącznik **Sterowanie** i przycisk **Wróć do planu**. Dziennik zdarzeń
(`termoplan/events`) zapisuje ręczne zmiany nastaw, wysłane polecenia i to, co Termoplan by wysłał;
diagnostyka zawiera wszystko, czego trzeba do analizy pokoju, także to, jak szybko każde urządzenie
potwierdzało nastawy.

## Sterowanie
Termoplan ustawia termostaty pomieszczenia tylko wtedy, gdy **Tylko obserwuj** jest wyłączone
(Konfiguruj → Ustawienia ogólne; domyślnie wyłączone) **i** przełącznik **Sterowanie**
pomieszczenia jest włączony (w nowym pomieszczeniu jest wyłączony). Przełącznik jest na
urządzeniu pomieszczenia, a dla wybranego pomieszczenia także u góry karty harmonogramu.
Zacznij od jednego pomieszczenia i przez kilka dni obserwuj jego zdarzenia, zanim włączysz
następne.

- Przy każdej zmianie planu każdy termostat pomieszczenia dostaje wartość z planu, zaokrągloną do
  kroku urządzenia i w jego zakresie. Urządzenie w trybie `auto` (własny program) jest przełączane
  na `heat`; urządzenie **wyłączone zostaje wyłączone**.
- Termoplan czeka, aż urządzenie zgłosi nową wartość, i ponawia po 30 s, 2 min i 5 min. Potem
  odpuszcza na godzinę (albo do kolejnego zgłoszenia urządzenia) i tworzy zgłoszenie naprawy.
  Najwyżej 20 poleceń na urządzenie na godzinę, żeby chronić baterie.
- **Ręczna zmiana** na dowolnym termostacie pomieszczenia (na urządzeniu, w Home Assistant albo
  przez automatyzację) obowiązuje dla całego pomieszczenia do najbliższej zmiany planu;
  **Wróć do planu** kończy ją wcześniej. Kończy ją też ustawienie z powrotem wartości z planu.
- Po starcie Home Assistant Termoplan czeka minutę, a potem przywraca plan na urządzeniach, które
  się od niego różnią (np. po wymianie baterii). Urządzenie niedostępne dostaje nastawę, gdy
  wróci. Kontrola co 5 minut powtarza polecenia, które urządzenie zgubiło.

## Karta harmonogramu
![Karta harmonogramu: dzień na wykresie, jego punkty i tydzień; kopiowanie w okienku](docs/images/schedule-card.png)

Na telefonie edytor i przegląd układają się w jedną kolumnę:

<img alt="Obie karty na telefonie" src="docs/images/phone.png" width="560">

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
liście punktów; na telefonie najwygodniejsza jest ta lista z przyciskami − i +. Dzień do edycji
wybierasz w tygodniu.
**Kopiuj na inne dni…** kopiuje widoczny dzień. Przycisk **?** objaśnia obsługę. Zmiany zapisują
się same. Jeśli ktoś w tym samym czasie zmieni ten sam dzień w innym miejscu, karta zapyta, którą
wersję zostawić.
Aktualizacja kart wymaga tylko odświeżenia przeglądarki.

## Karta przeglądu
```yaml
type: custom:termoplan-overview-card
title: Ogrzewanie               # opcjonalnie
rooms: [salon, sypialnia]       # opcjonalnie: pomieszczenia nad wykresem, w tej kolejności (domyślnie wszystkie)
chart_rooms: [salon]            # opcjonalnie: pomieszczenia na wykresie po otwarciu karty (domyślnie wszystkie)
show_stats: true                # opcjonalnie: „Dzień w liczbach” pod wykresem
show_events: true               # opcjonalnie: zdarzenia dnia pod wykresem
```

Jeden dzień (z ostatniego tygodnia, dziś albo jutro; wybór pod wykresem) pomieszczeń zaznaczonych
przyciskami nad wykresem, na jednej osi czasu: zadana jako gruba linia (przerywana tam, gdzie ustawiono ją
ręcznie), temperatura zmierzona jako cienka linia, a grzanie jako tło w kolorze pomieszczenia
(pomieszczenia grzejące naraz dzielą się jego wysokością). Do „teraz” zadana to nastawa
urządzenia, dalej plan. Pod wykresem: liczby dnia dla każdego pomieszczenia (czas grzania,
włączenia grzania, średnia odległość od zadanej, zmiany poza planem) i zdarzenia dnia. Historia pochodzi z
recordera.

## Rozwój
Wymagania: [uv](https://docs.astral.sh/uv/), Node.js 24+, Docker.

```sh
make setup   # instalacja zależności Pythona i frontendu
make check   # lint, typy, testy, budowanie
make dev     # lokalny Home Assistant pod http://localhost:18123 (dev / dev)
```
