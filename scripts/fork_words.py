"""The words the branding step changes, as tables: add a row here.

`_TARGETED_DISPLAY` names one file and the phrases replaced in it; `_PERSON_NAMES` and
`_PERSON_AUDIT` are the old names a person must not meet and where the check looks for them;
the `_INTERFACE_` tables are the menus' words, in English and in each catalog. The rules that
apply them are in `fork_branding.py`.
"""

import re

_TARGETED_DISPLAY = {
    "src/features/run/gradleRun.gradle": (("Runs a main class for OpenIDEA.", "Runs a main class for Coldwave."),),
    "crates/ide-extension/src/package.rs": (("is not an OpenIDEA plugin", "is not a Coldwave plugin"),),
    # The host's answer to a component built for a newer plugin interface: the test reads the product's name.
    "crates/ide-plugin/tests/api_compat.rs": (("update OpenIDEA", "update Coldwave"),),
    # The name the product gives itself to a language server, as upstream's test reads it (ours by hand until 25 Nov 2026).
    "crates/ide-lsp/tests/mock_server.rs": (('["name"], "OpenIDEA")', '["name"], "Coldwave")'),),
    # Our controls are rounded at 6px, as the frames draw them; compact mode's 3px is upstream's.
    "src/features/settings/__tests__/compactTreeInsets.test.ts": (
        ('expect(normal["--radius-control"]).toBe("4px");', 'expect(normal["--radius-control"]).toBe("6px");'),
        ("steps the control radius 4px → 3px (Component.arc 8 → 6)", "steps the control radius 6px → 3px"),
    ),
    "crates/ide-host/src/plugins/market.rs": (
        ("the marketplace needs a newer OpenIDEA", "the marketplace needs a newer Coldwave"),
        (": update OpenIDEA", ": update Coldwave"),
    ),
    # Names a person meets outside the app: a folder in their home, log files, and what the
    # app calls itself to the servers it talks to.
    "crates/ide-host/src/project.rs": (('.join(".openidea")', '.join(".coldwave")'),),
    # What the tool server answers for a folder that is not open, the name it gives itself to an agent's
    # client and the settings page it names: the test reads all three (the last two ours by hand until 25 Nov 2026).
    "crates/ide-mcp/tests/server.rs": (
        ("isn't open in OpenIDEA", "isn't open in Coldwave"),
        ('["name"], "OpenIDEA")', '["name"], "Coldwave")'),
        ("Settings › Agents › IDE MCP Server", "Settings › Agents › Editor MCP Server"),
    ),
    # The session's list of tool servers names the editor's own by what it is (McpPicker.tsx's rule in
    # fork_branding.py): upstream's test reads the row by that name.
    "e2e/agentMcp.spec.ts": (('await expect(sessionPopup).toContainText("openidea");', 'await expect(sessionPopup).toContainText("The editor");'),),
    # A game's own skills are in its `.coldwave` folder, beside `.agents/skills`.
    "crates/ide-agent/src/skills.rs": ((".openidea/skills", ".coldwave/skills"),),
    "src-tauri/src/logging.rs": (
        ('const PREFIX: &str = "openidea";', 'const PREFIX: &str = "coldwave";'),
        ('"openidea.2026-', '"coldwave.2026-'),
    ),
    "crates/ide-db/src/clickhouse.rs": (('concat!("OpenIDEA/"', 'concat!("Coldwave/"'),),
    "crates/ide-db/src/snowflake/mod.rs": (('concat!("OpenIDEA/"', 'concat!("Coldwave/"'),),
    "crates/ide-http/src/client.rs": (('concat!("OpenIDEA-HttpClient/"', 'concat!("Coldwave-HttpClient/"'),),
    # Names a person meets on disk or in a process list of the installed app: the socket of
    # the command, the helper that restarts the app.
    "crates/ide-cli/src/socket.rs": (
        ("\\pipe\\openidea-{:016x}", "\\pipe\\coldwave-{:016x}"),
        ('"openidea-{:016x}.sock"', '"coldwave-{:016x}.sock"'),
    ),
    "src-tauri/src/relaunch.rs": (('"openidea-restart"', '"coldwave-restart"'),),
    # What a person reads in the terminal's generated shell files, and
    # the names of the app's entries in the login keychain. Nobody has the app yet, so no
    # entry under the earlier names exists to be carried over.
    "crates/ide-terminal/src/integration.rs": (
        ("# OpenIDEA shell integration (generated)", "# Coldwave shell integration (generated)"),
        ("since OpenIDEA starts zsh", "since Coldwave starts zsh"),
    ),
    "crates/ide-ssh/src/secrets.rs": (
        ('const SERVICE: &str = "ai.l0ng.openidea";', 'const SERVICE: &str = "com.joydle.coldwave";'),
    ),
    "src-tauri/src/commands/plugin/keychain.rs": (
        ("ai.l0ng.openidea.plugin.", "com.joydle.coldwave.plugin."),
    ),
    # The project's folder is `.coldwave` and the old one is still read (crates/ide-core/src/project_dir.rs).
    # Where upstream's code lists folders to pass over, ours passes over both; where its tests name the
    # folder a new project gets, ours name the new one. By hand until 26 Nov 2026.
    "crates/ide-build/src/kotlin_bridge.rs": (('".git" | ".openidea")', '".git" | ".openidea" | ".coldwave")'),),
    "crates/ide-host/src/kotlin_bridge.rs": (('"node_modules" | ".openidea")', '"node_modules" | ".openidea" | ".coldwave")'),),
    "crates/ide-core/src/remote_settings.rs": (('".idea", ".openidea", ".DS_Store"', '".idea", ".openidea", ".coldwave", ".DS_Store"'),),
    "crates/ide-dap/src/kotlin.rs": (
        (
            '                    Some(".git" | ".gradle" | "build" | "target" | "node_modules" | ".idea" | ".openidea")\n',
            '                    Some(\n                        ".git" | ".gradle" | "build" | "target" | "node_modules" | ".idea" | ".openidea" | ".coldwave"\n                    )\n',
        ),
    ),
    "crates/ide-vcs/src/compare.rs": (
        (
            '        .filter(|entry| entry.file_name() != ".git" && entry.file_name() != ".openidea")\n',
            '        .filter(|entry| {\n            entry.file_name() != ".git" && entry.file_name() != ".openidea" && entry.file_name() != ".coldwave"\n        })\n',
        ),
    ),
    "crates/ide-run/src/lib.rs": (
        ("user configs persist in `.openidea/run.toml`.", "user configs persist in the project configuration folder (`run.toml`)."),
        (
            "Stored in the workspace (`.openidea/run.local.toml`, not shared) instead of `run.toml`.",
            "Stored in the project configuration folder as private `run.local.toml` instead of shared `run.toml`.",
        ),
    ),
    "crates/ide-run/tests/config.rs": (('join(".openidea/', 'join(".coldwave/'),),
    "crates/ide-run/tests/detect.rs": (('join(".openidea/', 'join(".coldwave/'),),
    "crates/ide-run/tests/import_vscode.rs": (('join(".openidea/', 'join(".coldwave/'),),
    "crates/ide-scaffold/src/engine/tests.rs": (('".openidea/settings.toml"', '".coldwave/settings.toml"'),),
    "crates/ide-sdk/src/tests.rs": (('.join(".openidea")', '.join(".coldwave")'),),
}
# One file and the phrases replaced in it after every general rule, for files the step already reads
# (those under `src/` and the ones its other tables name), where `_TARGETED_DISPLAY` would take the
# general rules away. By hand until 26 Nov 2026.
_TARGETED_AFTER = {
    # Folders passed over: both names.
    "src/editor/navigation/implementationGutter.ts": (("|\\.openidea|node_modules", "|\\.openidea|\\.coldwave|node_modules"),),
    "src/platform/remoteSettings.ts": (('".idea", ".openidea", ".DS_Store"', '".idea", ".openidea", ".coldwave", ".DS_Store"'),),
    # The settings window does not name the folder.
    "src/features/settings/dialog/SettingsDialog.tsx": (
        ("Saved to .coldwave/settings.toml in this project; overrides", "Saved to project settings; overrides"),
    ),
    # A report of a start that failed opens the chooser of our issue forms, not a form of upstream's.
    "public/boot.js": (("/issues/new?template=bug_report.yml", "/issues/new/choose"),),
    "e2e/boot.spec.ts": (("/issues/new?template=bug_report.yml", "/issues/new/choose"),),
}
# The per-project folder and the vim file as the app's own text names them. A project that
# already has the old folder is still read (crates/ide-core/src/project_dir.rs); nothing a
# person reads says the old name.
_PERSON_NAMES = (
    (".openidea/settings.toml", ".coldwave/settings.toml"),
    (".openidea/run.toml", ".coldwave/run.toml"),
    (".openidea/changelists.json", ".coldwave/changelists.json"),
    (".openidea/shelf", ".coldwave/shelf"),
    (".openidea/skills", ".coldwave/skills"),
    (".openidea/plugins", ".coldwave/plugins"),
    (".openidea/run.local.toml", ".coldwave/run.local.toml"),
    ("openideavimrc", "coldwavevimrc"),
)
# What `branding --check` refuses to find in the app's own sources: each is a place the old
# name would reach a person. In `src/` any line of code that names the old folder counts
# (comments and tests do not, anywhere), so a string upstream adds later is caught without a rule here.
_PERSON_AUDIT = (
    (re.compile(r"(?<![\w.])\.openidea/|openideavimrc"), ("src/",)),
    (re.compile(r'user_agent\(concat!\("OpenIDEA'), ("crates/", "src-tauri/src/")),
    (re.compile(r'const PREFIX: &str = "openidea"'), ("src-tauri/src/logging.rs",)),
    (re.compile(r'\.join\("\.openidea"\)\s*\.join\("worktrees"\)'), ("crates/ide-host/src/project.rs",)),
    # What the app says it is, where the system shows it (Finder, Explorer, a package list).
    (re.compile(r"inspired by IntelliJ IDEA"), ("package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml")),
    # The line under the name, on the window with no project and wherever else it is drawn.
    (re.compile(r'"app\.about\.tagline": ".*(?:\bIDE\b|IntelliJ)'), ("src/platform/locales/",)),
    (re.compile(r"Enable openidea for this session"), ("src/features/", "src/platform/locales/")),
    # The app registers our About; upstream's own window says the upstream product.
    (re.compile(r'AboutOverlay\b.*from "\./AboutDialog"'), ("src/features/app/index.ts",)),
    (re.compile(r'\{ name: "openidea", branch:'), ("src/features/settings/pages/editor/colorScheme.tsx",)),
    (re.compile(r"À propos d'Coldwave"), ("src/platform/locales/",)),
    (re.compile(r'eprintln!\("OpenIDEA'), ("src-tauri/src/",)),
    (re.compile(r'"copyright": ".*OpenIDEA'), ("src-tauri/tauri.conf.json",)),
    # A debug build's data folder is named by its identifier.
    (re.compile(r"ai\.l0ng\.openidea\.dev\.w"), ("src-tauri/src/dev.rs", "scripts/dev-session.ts")),
    # The menus do not call the app an IDE.
    (re.compile(r"Manage IDE Settings|Zoom In IDE|Zoom Out IDE|Reset IDE Zoom"),
     ("src-tauri/src/menu.rs", "crates/ide-host/src/menu.rs", "src/platform/locales/", "src/features/settings/")),
    # Nor does what a game maker reads about agents and the editor's own tools.
    (re.compile(r"<T>[^<]*\bIDE\b"), ("src/features/agents/",)),
    (re.compile(r"Built-in IDE|IDE MCP (?:Settings|Server)|IDE chat|connect to the IDE\.|the running IDE\.|Only the IDE's own settings"),
     ("src/features/agents/", "src/features/crew/", "src/features/settings/", "src/platform/locales/")),
    # The app asks no plugin marketplace until the person sets one: upstream's index is not ours to call.
    (re.compile(r"set_default_market_url\(\s*Some"), ("src-tauri/src/", "crates/")),
    (re.compile(r"There is no online plugin repository|use the default repository"),
     ("src/features/plugins/", "src/platform/locales/")),
)
# The menus call the app what it is to a game maker, not an IDE: the English labels (in the
# native menu, the action titles and the catalogs' keys), then each catalog's own wording.
_INTERFACE_WORDS = (
    ("Manage IDE Settings", "Manage Settings"),
    ("Zoom In IDE", "Zoom In Interface"),
    ("Zoom Out IDE", "Zoom Out Interface"),
    ("Reset IDE Zoom", "Reset Interface Zoom"),
    # What a game maker reads about agents and the editor's own tools. The longer text first.
    ("Built-in IDE tools", "Built-in editor tools"),
    ("Built-in IDE", "Built into the editor"),
    ("IDE MCP Settings", "Editor MCP Settings"),
    ("IDE MCP Server", "Editor MCP Server"),
    ("chat and connect to the IDE.", "chat and connect to the editor."),
    ("which relays to the running IDE.", "which relays to the running editor."),
    ("Only the IDE's own settings can turn this on", "Only the editor's own settings can turn this on"),
    ("Open Crew member in IDE chat", "Open Crew member in editor chat"),
    ("Open in IDE chat", "Open in editor chat"),
    # Coldwave has no plugin marketplace of its own (see _no_default_market).
    ("There is no online plugin repository", "No plugin marketplace is set"),
    ("Leave empty to use the default repository.", "Leave empty for no marketplace."),
    # Two labels say what they are without the folder's name (the folder is named beside them).
    ("Project (.coldwave/plugins)", "Project plugins"),
    ("Store as project file (.coldwave/run.toml); otherwise in the workspace (.coldwave/run.local.toml)",
     "Store as project file; otherwise in workspace"),
)
_INTERFACE_TRANSLATIONS = (
    ("Gérer les paramètres de l'IDE", "Gérer les paramètres"),
    ("Zoom avant de l'IDE", "Zoom avant de l'interface"),
    ("Zoom arrière de l'IDE", "Zoom arrière de l'interface"),
    ("Réinitialiser le zoom de l'IDE", "Réinitialiser le zoom de l'interface"),
    ("Administrar configuración del IDE", "Administrar configuración"),
    ("Acercar zoom del IDE", "Acercar zoom de la interfaz"),
    ("Alejar zoom del IDE", "Alejar zoom de la interfaz"),
    ("Restablecer zoom del IDE", "Restablecer zoom de la interfaz"),
    ("Acercar IDE", "Acercar interfaz"),
    ("Alejar IDE", "Alejar interfaz"),
    ("Gerenciar configurações da IDE", "Gerenciar configurações"),
    ("Aumentar zoom da IDE", "Aumentar zoom da interface"),
    ("Diminuir zoom da IDE", "Diminuir zoom da interface"),
    ("Redefinir zoom da IDE", "Redefinir zoom da interface"),
    ("Zarządzaj ustawieniami IDE", "Zarządzaj ustawieniami"),
    ("Powiększ interfejs IDE", "Powiększ interfejs"),
    ("Oddal interfejs IDE", "Oddal interfejs"),
    ("Pomniejsz interfejs IDE", "Pomniejsz interfejs"),
    ("Zresetuj powiększenie interfejsu IDE", "Zresetuj powiększenie interfejsu"),
    ("Zresetuj powiększenie IDE", "Zresetuj powiększenie interfejsu"),
    ("IDE 설정 관리", "설정 관리"),
    ("IDE 확대/축소 초기화", "인터페이스 확대/축소 초기화"),
    ("IDE 확대", "인터페이스 확대"),
    ("IDE 축소", "인터페이스 축소"),
    ("管理 IDE 设置", "管理设置"),
    ("放大 IDE", "放大界面"),
    ("缩小 IDE", "缩小界面"),
    ("重置 IDE 缩放", "重置界面缩放"),
    ("内置 IDE 工具", "内置编辑器工具"),
    ("内置 IDE", "编辑器内置"),
    ("IDE MCP 设置", "编辑器 MCP 设置"),
    ("IDE MCP 服务器", "编辑器 MCP 服务器"),
    ("安装编程 Agent，并配置其启动方式、聊天行为以及与 IDE 的连接。", "安装编程 Agent，并配置其启动方式、聊天行为以及与编辑器的连接。"),
    ("HTTP 配置包含令牌：只有同时使用固定端口并保留令牌时，它在 Coldwave 重启后才继续有效。stdio 配置会启动 Coldwave 的可执行文件，由它转发到正在运行的 IDE。",
     "HTTP 配置包含令牌：只有同时使用固定端口并保留令牌时，它在 Coldwave 重启后才继续有效。stdio 配置会启动 Coldwave 的可执行文件，由它转发到正在运行的编辑器。"),
    ("运行配置、终端命令以及其他会修改项目的工具直接执行、不再询问，适合无人值守的智能体。只能在 IDE 自身的设置里开启，项目设置无法开启。",
     "运行配置、终端命令以及其他会修改项目的工具直接执行、不再询问，适合无人值守的智能体。只能在编辑器自身的设置里开启，项目设置无法开启。"),
    ("在 IDE 聊天中打开 Crew 成员", "在编辑器聊天中打开 Crew 成员"),
    ("在 IDE 聊天中打开", "在编辑器聊天中打开"),
    ("No hay ningún repositorio de plugins en línea", "No hay ningún Marketplace de plugins configurado"),
    ("Il n'y a pas de dépôt de plugins en ligne", "Aucun Marketplace de plugins n'est configuré"),
    ("온라인 플러그인 저장소가 없습니다", "설정된 플러그인 마켓플레이스가 없습니다"),
    ("Brak internetowego repozytorium wtyczek", "Nie ustawiono rynku wtyczek (Marketplace)"),
    ("Não há repositório de plugins online", "Nenhum Marketplace de plugins está configurado"),
    ("没有在线插件仓库", "未设置插件市场"),
    ("Déjelo vacío para usar el repositorio predeterminado.", "Déjelo vacío para no usar ningún Marketplace."),
    ("비워 두면 기본 저장소를 사용합니다.", "비워 두면 마켓플레이스를 사용하지 않습니다."),
    ("留空则使用默认仓库。", "留空则不使用插件市场。"),
    # The title of About, where the name follows an elided article.
    ("À propos d'Coldwave", "À propos de Coldwave"),
)
# The same wording in the catalogs that came later, each in its own words for "interface",
# "editor" and "marketplace". Applied to that catalog only, after the shared list.
_INTERFACE_TRANSLATIONS_OF = {
    "zh-TW": (
        ("管理 IDE 設定", "管理設定"),
        ("放大界面", "放大介面"),
        ("縮小 IDE", "縮小介面"),
        ("重設 IDE 縮放", "重設介面縮放"),
        ("內建 IDE 工具", "內建編輯器工具"),
        ("內建 IDE", "編輯器內建"),
        ("IDE MCP 設定", "編輯器 MCP 設定"),
        ("IDE MCP 伺服器", "編輯器 MCP 伺服器"),
        ("安裝程式設計 Agent，並設定其啟動方式、聊天行為以及與 IDE 的連線。", "安裝程式設計 Agent，並設定其啟動方式、聊天行為以及與編輯器的連線。"),
        ("HTTP 組態包含令牌：只有同時使用固定埠並保留令牌時，它在 Coldwave 重啟後才繼續有效。stdio 組態會啟動 Coldwave 的可執行檔案，由它轉發到正在執行的 IDE。",
         "HTTP 組態包含令牌：只有同時使用固定埠並保留令牌時，它在 Coldwave 重啟後才繼續有效。stdio 組態會啟動 Coldwave 的可執行檔案，由它轉發到正在執行的編輯器。"),
        ("執行組態、終端機命令以及其他會修改專案的工具直接執行、不再詢問，適合無人值守的代理。只能在 IDE 自身的設定裡開啟，專案設定無法開啟。",
         "執行組態、終端機命令以及其他會修改專案的工具直接執行、不再詢問，適合無人值守的代理。只能在編輯器自身的設定裡開啟，專案設定無法開啟。"),
        ("專案 (.coldwave/plugins)", "專案外掛"),
        ("儲存為專案檔案（.coldwave/run.toml）；否則儲存在工作區中（.coldwave/run.local.toml）", "儲存為專案檔案；否則儲存在工作區中"),
        ("沒有線上外掛存放庫", "未設定外掛市場"),
        ("留空則使用預設存放庫。", "留空則不使用外掛市場。"),
    ),
    "tr": (
        ("IDE Ayarlarını Yönet", "Ayarları Yönet"),
        ("IDE'yi Yakınlaştır", "Arayüzü Yakınlaştır"),
        ("IDE'yi Uzaklaştır", "Arayüzü Uzaklaştır"),
        ("IDE Yakınlaştırmasını Sıfırla", "Arayüz Yakınlaştırmasını Sıfırla"),
        ("Yerleşik IDE araçları", "Yerleşik düzenleyici araçları"),
        ("Yerleşik IDE", "Düzenleyiciye yerleşik"),
        ("IDE MCP Ayarları", "Düzenleyici MCP Ayarları"),
        ("IDE MCP Sunucusu", "Düzenleyici MCP Sunucusu"),
        ("Kodlama ajanlarını yükleyin ve başlatılma, sohbet etme ve IDE'ye bağlanma yöntemlerini yapılandırın.",
         "Kodlama ajanlarını yükleyin ve başlatılma, sohbet etme ve düzenleyiciye bağlanma yöntemlerini yapılandırın."),
        ("HTTP yapılandırması token içerir. Coldwave yeniden başlatıldıktan sonra çalışmaya devam etmesi için sabit bağlantı noktası ve saklanan token gerekir. stdio yapılandırması ise Coldwave'nın yürütülebilir dosyasını başlatıp çalışan IDE'ye yönlendirir.",
         "HTTP yapılandırması token içerir. Coldwave yeniden başlatıldıktan sonra çalışmaya devam etmesi için sabit bağlantı noktası ve saklanan token gerekir. stdio yapılandırması ise Coldwave'nın yürütülebilir dosyasını başlatıp çalışan düzenleyiciye yönlendirir."),
        ("Gözetimsiz ajanlar için projeyi değiştiren çalıştırma yapılandırmaları, terminal komutları ve diğer araçlar onay istemeden başlar. Bu seçenek yalnızca IDE ayarlarından etkinleştirilebilir, proje ayarlarından değil.",
         "Gözetimsiz ajanlar için projeyi değiştiren çalıştırma yapılandırmaları, terminal komutları ve diğer araçlar onay istemeden başlar. Bu seçenek yalnızca düzenleyicinin kendi ayarlarından etkinleştirilebilir, proje ayarlarından değil."),
        ("Proje (.coldwave/plugins)", "Proje eklentileri"),
        ("Proje dosyası olarak sakla (.coldwave/run.toml); aksi halde çalışma alanında (.coldwave/run.local.toml)",
         "Proje dosyası olarak sakla; aksi halde çalışma alanında"),
        ("Çevrimiçi eklenti deposu yok", "Eklenti pazarı ayarlanmadı"),
        ("Varsayılan depoyu kullanmak için boş bırakın.", "Eklenti pazarı kullanmamak için boş bırakın."),
    ),
    "ru": (
        ("Управление настройками IDE", "Управление настройками"),
        ("Увеличить масштаб IDE", "Увеличить масштаб интерфейса"),
        ("Уменьшить масштаб IDE", "Уменьшить масштаб интерфейса"),
        ("Сбросить масштаб IDE", "Сбросить масштаб интерфейса"),
        ("Встроенные инструменты IDE", "Встроенные инструменты редактора"),
        ("Встроенный в IDE", "Встроенный в редактор"),
        ("Настройки MCP в IDE", "Настройки MCP редактора"),
        ("MCP-сервер IDE", "MCP-сервер редактора"),
        ("Установите агентов разработки и настройте их запуск, чат и подключение к IDE.",
         "Установите агентов разработки и настройте их запуск, чат и подключение к редактору."),
        ("Конфигурация HTTP содержит токен: она продолжит работать после перезапуска Coldwave только при фиксированном порту и сохранённом токене. Конфигурация stdio запускает исполняемый файл Coldwave, который перенаправляет запросы в запущенную IDE.",
         "Конфигурация HTTP содержит токен: она продолжит работать после перезапуска Coldwave только при фиксированном порту и сохранённом токене. Конфигурация stdio запускает исполняемый файл Coldwave, который перенаправляет запросы в запущенный редактор."),
        ("Конфигурации запуска, команды терминала и другие инструменты, изменяющие проект, запускаются без запроса — для автономной работы агентов. Эту настройку можно включить только в параметрах самой IDE, но не проекта.",
         "Конфигурации запуска, команды терминала и другие инструменты, изменяющие проект, запускаются без запроса — для автономной работы агентов. Эту настройку можно включить только в параметрах самого редактора, но не проекта."),
        ("Включить openidea для этой сессии", "Включить инструменты Coldwave для этой сессии"),
        ("Проект (.coldwave/plugins)", "Плагины проекта"),
        ("Сохранить как файл проекта (.coldwave/run.toml); иначе — в рабочей области (.coldwave/run.local.toml)",
         "Сохранить как файл проекта; иначе — в рабочей области"),
        ("Нет онлайн-репозитория плагинов", "Маркетплейс плагинов не задан"),
        ("Оставьте пустым, чтобы использовать репозиторий по умолчанию.", "Оставьте пустым, чтобы не использовать маркетплейс."),
    ),
}
# Outside `src/`, the files whose lines a person reads: the app menu, and what the tool server
# answers an agent's client (it names a settings page by the name the page has here).
_INTERFACE_SOURCES = {"src-tauri/src/menu.rs", "crates/ide-host/src/menu.rs", "crates/ide-mcp/src/protocol.rs", "crates/ide-mcp/tests/server.rs"}
