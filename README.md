# check-screens — скилл Claude Code для проверки вёрстки на всех экранах

Проверяет страницы любого веб-проекта на ширине 320, 390, 768, 1024, 1440 и 2560 px
в headless Chrome:

- горизонтальная прокрутка страницы;
- элементы, вылезающие за экран;
- текст, который обрезан или вылезает из своего блока;
- модалки и шторки, которые не влезают в экран;
- кнопки ниже 40 px на телефонной ширине;
- ошибки консоли;
- скриншоты каждой ширины, чтобы посмотреть глазами.

Нужны Node.js 22+ и Google Chrome (или Edge). npm-пакеты не нужны.

## Установка

Скопировать папку `check-screens` в глобальную папку скиллов Claude Code:

- Windows: `C:\Users\<имя>\.claude\skills\check-screens\`
- macOS / Linux: `~/.claude/skills/check-screens/`

Одной командой (Git Bash, macOS, Linux):

```sh
mkdir -p ~/.claude/skills && cd ~/.claude/skills && \
curl -L https://github.com/angelrastaman153-hue/claude-skill-check-screens/archive/refs/heads/master.tar.gz \
  | tar xz --strip-components=1 claude-skill-check-screens-master/check-screens
```

Скилл появится в Claude Code после перезапуска или в новой сессии.

## Настройка проекта

Положить в проект `.claude/screens.json` (образец — `check-screens/screens.example.json`):
адрес сайта, страницы по умолчанию и способ входа. Пароли в файл не пишутся — только имя
env-файла и ключи. Без файла скилл тоже работает: спросит адрес и проверит страницы без входа.

## Запуск вручную

```sh
node ~/.claude/skills/check-screens/cdp-check.mjs "/,/about" --base http://localhost:5173
node ~/.claude/skills/check-screens/cdp-check.mjs "/clients|#open-menu" --as admin --widths 320,390
```

Отчёт печатается в консоль и сохраняется в `report.json`, скриншоты — `shot-*.png` в папке `--out`.
