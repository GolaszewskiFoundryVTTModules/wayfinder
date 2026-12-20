# Wayfinder — fork stołu

Fork modułu [7H3LaughingMan/wayfinder](https://github.com/7H3LaughingMan/wayfinder) (wyszukiwanie ścieżki przy
przeciąganiu żetonu) dla światów stołu. Praca idzie na gałęzi `table`, założonej z tagu wydania oryginału; `main` stoi
tak jak u oryginału. Id modułu zostaje `wayfinder`, bo pod nim świat i klienci trzymają ustawienia i skróty modułu.

## Czym różni się od oryginału

- **Wrogie żetony blokują ścieżkę.** Wyszukiwanie oryginału (A* w Rust/WASM) zna ściany, regiony i mgłę wojny, ale nie
  żetony; oryginał tego nie przyjął (issue #19 — zablokowałoby Przedzieranie Się). Zasada PF2e (Player Core, s. 422):
  przez przestrzeń istoty chętnej można przejść, przez przestrzeń niechętnej — tylko Przedzierając Się. Żeton blokuje,
  gdy:
  - stoi na tej samej scenie i na tym samym poziomie (Foundry 14) co poruszany i nie jest nim samym;
  - jest wrogi poruszanemu: w PF2e `Actor#isEnemyOf` między istotami (`isOfType("creature")` — łupy, pułapki
    i pojazdy nie blokują); w systemie bez `isEnemyOf` żetony przyjazne i wrogie blokują się wzajemnie, neutralne
    i sekretne nigdy;
  - widzi go bieżący użytkownik (`Token#visible`), więc ścieżka nie zdradza wroga, którego gracz nie widzi;
  - nie jest pokonany: w PF2e `Actor#isDead` (status martwy albo 0 PW bez umierającego i nieprzytomnego), poza tym
    `Combatant#isDefeated` albo status `CONFIG.specialStatusEffects.DEFEATED`. Ciało zostawione na mapie nie blokuje;
  - nie jest nieprzytomny, chyba że jest większy od poruszanego: przestrzeń leżącej istoty nieprzytomnej albo
    martwej, nie większej od siebie, można dzielić (Player Core, s. 422, "Prone and Incapacitated Creatures"),
    a Nieprzytomność przewraca. Nieprzytomność to w PF2e stan `unconscious` (`Actor#hasCondition`), poza tym status
    `unconscious`; rozmiar porównuje w PF2e `ActorSizePF2e#isLargerThan` (Mały jest mniejszy od Średniego), poza tym
    szerokość i wysokość żetonów. Nieprzytomny wróg większy od poruszanego blokuje dalej.

  Działa w obie strony — MG przeciągający potwora omija bohaterów. Porównanie obejmuje całe kształty: pola z
  `TokenDocument#getOccupiedGridSpaceOffsets` (z wysokością `k` i głębokością) wobec kształtu poruszanego żetonu na
  każdym kroku wyszukiwania, na siatce kwadratowej i heksagonalnej. Pola zajmowane przez poruszany żeton na starcie
  nie blokują, więc zawsze może z nich zejść. Cel albo jawny punkt trasy na wrogu zachowuje się jak cel nieosiągalny
  w oryginale: ścieżka kończy się na ostatnim osiągniętym punkcie, resztę Foundry pokazuje jako nieosiągalną; WASM
  rozpoznaje taki cel od razu, zamiast przeszukiwać mapę do końca.
- **Ustawienie i skrót.** Ustawienie świata "Wrogie Żetony Blokują Ścieżkę" (`blockHostileTokens`, domyślnie
  włączone) wyłącza blokowanie. Przytrzymany skrót "Ignorowanie Wrogich Żetonów" (`ignoreHostileTokens`, domyślnie
  `V`, także z Shiftem) wyłącza je na czas przeciągania — tak gracz planuje Przedzieranie Się. Naciśnięcie i puszczenie
  klawisza przelicza ścieżkę od razu (`TokenLayer#recalculatePlannedMovementPaths`). Gołe `V` jest wolne w rdzeniu
  i w modułach stołu (rdzeń ma `Ctrl+V`, PF2e Visioner `Ctrl+Shift+V`); sąsiednie klawisze lewej ręki są zajęte
  (`C`, `F`, `G`, `R`, `T`, `X`, `Z`, WASD, `Q`/`E`).
- **Technicznie:** JS liczy zajęte pola przy każdym wyszukiwaniu (żetony ciągle się ruszają, WASM niczego nie
  zapamiętuje) i podaje je nowym, ostatnim parametrem `Wayfinder#findMovementPath` (tablica `GridOffset3D`).
  `TokenManager` (`wasm/types/wayfinder/token_manager.rs`) odrzuca węzeł, którego kształt nachodzi na zajęte pole —
  w następnikach A* i w skrócie prostej drogi do celu (`calculate_cost`).
- `module.json` bez `manifest` i `download`, więc aktualizacja Foundry nie podmieni forka oryginałem; wersja to
  wydanie oryginału z czwartym członem (`14.1.3.1`). Oryginał trzyma w repo wersję zastępczą, a prawdziwą wstawia
  workflow wydania z tagu; fork trzyma ją w `module.json`. `url`, `readme` (gałąź `table`) i `bugs` wskazują fork
  [GolaszewskiFoundryVTTModules/wayfinder](https://github.com/GolaszewskiFoundryVTTModules/wayfinder); `license`
  i `changelog` zostają przy oryginale.

## Build i wdrożenie

Wymaga Rusta z celem `wasm32-unknown-unknown`, `wasm-pack` (w `~/.cargo/bin`), Node 24 i pnpm przez corepack.

```
export PATH="$HOME/.cargo/bin:$PATH"
corepack pnpm install
corepack pnpm run package                  # wasm-pack build, vite build → dist/, pakiet → package/wayfinder
foundry-server deploy package/wayfinder
```

`package` woła `wasm-pack` i `vite` wprost, bo `pnpm run build` oryginału woła zagnieżdżone `pnpm`, którego bez
globalnej instalacji nie ma w PATH. `build/package.ts` składa w `package/wayfinder` (poza gitem) te pliki, które
pakuje workflow wydania oryginału (`.github/workflows/main.yml`): `module.json`, `dist/`, `languages/`, `toolclips/`,
`LICENSE.md`, `README.md`, `CHANGELOG.md`. Workflow zostaje jak u oryginału; uruchamia go tylko opublikowanie wydania
na GitHubie, którego fork nie robi.

Testy: `cargo test --lib` (natywnie, `TokenManager`) i scenariusz Foundry `tests/foundry/hostile-tokens.js`
w środowisku testowym; profil `pl-pf2e-wardens` dowiązuje `package/wayfinder`:

```
foundry-testbench run pl-pf2e-wardens tests/foundry/hostile-tokens.js --fresh
```

Scenariusz buduje własne sceny (kwadratową, heksagonalną i z wizją), aktorów i żetony, sprawdza ścieżki
`Token#findMovementPath` i sprząta po sobie. Konto MG widzi wszystkie żetony, więc regułę widoczności sprawdza wizją
kontrolowanego żetonu (MG z kontrolowanym żetonem widzi jego oczami), nie kontem gracza i ukrytym żetonem.

Polski przekład napisów jest w workspace PF2e, `translation/modules/wayfinder/pl/pl.json`; angielski plik języka
bierze stamtąd ekstraktor przekładu (`tools/PackExtractor/config.json`, wpis `wayfinder`).

## Nowe wydanie oryginału

`git fetch upstream`, merge jego tagu na `table` (konflikty mogą wyjść tam, gdzie fork przekazuje `token_manager`
przez `find_path` i `calculate_cost` siatek), wersja w `module.json` — nowe wydanie oryginału z `.1`,
`corepack pnpm run package`, `cargo test --lib`, scenariusz, deploy.
