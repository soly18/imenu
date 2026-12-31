/**
 * Database Migration — iMenu25
 * Run with: npm run migrate (from backend/)
 * Creates all tables in the correct order (respects FK constraints)
 */

import { pool } from './connection';

const migrations: string[] = [

  // ── Core config ──────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS branches (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    address       VARCHAR(255),
    phone         VARCHAR(50),
    tax_id        VARCHAR(50),
    primary_lang  VARCHAR(5)  DEFAULT 'he',
    secondary_lang VARCHAR(5) DEFAULT 'en',
    currency_code VARCHAR(5)  DEFAULT 'ILS',
    vat_rate      DECIMAL(5,2) DEFAULT 17.00,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS terminals (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    name        VARCHAR(100) NOT NULL,
    ip_address  VARCHAR(45),
    is_active   BOOLEAN DEFAULT TRUE,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Employees ────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS employees (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    branch_id     INT NOT NULL,
    code          VARCHAR(20) NOT NULL UNIQUE,
    first_name    VARCHAR(100) NOT NULL,
    last_name     VARCHAR(100) NOT NULL,
    role          ENUM('admin','manager','cashier','waiter','kitchen') DEFAULT 'waiter',
    pin           VARCHAR(255) NOT NULL COMMENT 'bcrypt hash',
    language      VARCHAR(5) DEFAULT 'he',
    phone         VARCHAR(50),
    email         VARCHAR(255),
    is_active     BOOLEAN DEFAULT TRUE,
    hourly_rate   DECIMAL(8,2),
    hire_date     DATE,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS employee_clock_events (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    employee_id   INT NOT NULL,
    event_type    ENUM('clock_in','clock_out') NOT NULL,
    event_time    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    terminal_id   INT,
    notes         VARCHAR(255),
    FOREIGN KEY (employee_id) REFERENCES employees(id),
    FOREIGN KEY (terminal_id) REFERENCES terminals(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Attendance & payroll ─────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS employee_groups (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    name        VARCHAR(80) NOT NULL,
    role        ENUM('admin','manager','cashier','waiter','kitchen') NOT NULL DEFAULT 'waiter',
    hourly_rate DECIMAL(8,2) NULL,                 -- used for an employee of the group who has no rate of his own
    sort_order  INT NOT NULL DEFAULT 0,
    is_active   BOOLEAN NOT NULL DEFAULT 1,
    UNIQUE KEY uq_group (branch_id, name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS shifts (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    branch_id     INT NOT NULL,
    employee_id   INT NOT NULL,
    clock_in      DATETIME NOT NULL,
    clock_out     DATETIME NULL,
    in_source     VARCHAR(20) NOT NULL DEFAULT 'pin',          -- pin | app | fingerprint | manual
    out_source    VARCHAR(20) NULL,
    device_uid    VARCHAR(64) NULL,
    auto_closed   BOOLEAN NOT NULL DEFAULT 0,                  -- closed by the system (forgotten exit): needs a manager's look
    edited_by     INT NULL,
    edited_at     DATETIME NULL,
    notes         VARCHAR(255) NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_shifts_branch_in (branch_id, clock_in),
    INDEX idx_shifts_emp (employee_id, clock_out),
    FOREIGN KEY (employee_id) REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS employee_rates (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    employee_id    INT NOT NULL,
    effective_from DATE NOT NULL,
    hourly_rate    DECIMAL(8,2) NOT NULL,
    created_by     INT NULL,
    created_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_rate (employee_id, effective_from),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS payroll_settings (
    branch_id        INT PRIMARY KEY,
    daily_norm_hours DECIMAL(4,2) NOT NULL DEFAULT 8,
    weekly_norm_hours DECIMAL(5,2) NOT NULL DEFAULT 42,
    ot1_hours        DECIMAL(3,1) NOT NULL DEFAULT 2,          -- how many overtime hours are paid at the first overtime rate
    pct_ot1          DECIMAL(5,1) NOT NULL DEFAULT 125,
    pct_ot2          DECIMAL(5,1) NOT NULL DEFAULT 150,
    pct_rest         DECIMAL(5,1) NOT NULL DEFAULT 150,        -- hours inside Shabbat / holiday
    pct_rest_ot1     DECIMAL(5,1) NOT NULL DEFAULT 175,
    pct_rest_ot2     DECIMAL(5,1) NOT NULL DEFAULT 200,
    max_shift_hours  DECIMAL(4,1) NOT NULL DEFAULT 14,         -- an open shift older than this is closed by the system and flagged (0 = never)
    shabbat_city     VARCHAR(20) NOT NULL DEFAULT 'jerusalem',
    candle_minutes   INT NOT NULL DEFAULT 40,                  -- before sunset on Friday
    havdalah_minutes INT NOT NULL DEFAULT 40,                  -- after sunset on Saturday
    updated_at       DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS rest_periods (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    branch_id  INT NOT NULL,
    kind       ENUM('shabbat','holiday') NOT NULL DEFAULT 'shabbat',
    label      VARCHAR(80) NULL,
    starts_at  DATETIME NOT NULL,
    ends_at    DATETIME NOT NULL,
    UNIQUE KEY uq_rest (branch_id, starts_at),
    INDEX idx_rest_end (branch_id, ends_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS biometric_devices (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    branch_id    INT NOT NULL,
    name         VARCHAR(80) NOT NULL,
    driver       VARCHAR(30) NOT NULL DEFAULT 'generic',        -- the model's driver (the two fingerprint models are added later)
    host         VARCHAR(120) NULL,
    port         INT NULL,
    device_key   VARCHAR(64) NOT NULL UNIQUE,                   -- the terminal / bridge sends it with every punch
    is_active    BOOLEAN NOT NULL DEFAULT 1,
    last_seen_at DATETIME NULL,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS employee_biometrics (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    employee_id    INT NOT NULL,
    device_id      INT NULL,                                    -- NULL = the same user number on every device
    device_user_id VARCHAR(40) NOT NULL,
    UNIQUE KEY uq_bio (device_id, device_user_id, employee_id),
    INDEX idx_bio_user (device_user_id),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS refresh_tokens (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    employee_id   INT NOT NULL,
    token_hash    VARCHAR(255) NOT NULL,
    expires_at    DATETIME NOT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Menu ────────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS menu_groups (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    name_primary    VARCHAR(200) NOT NULL,
    name_secondary  VARCHAR(200),
    sort_order      INT DEFAULT 0,
    color           VARCHAR(7) COMMENT 'hex color',
    image_url       VARCHAR(500),
    is_active       BOOLEAN DEFAULT TRUE,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS menu_items (
    id                INT AUTO_INCREMENT PRIMARY KEY,
    group_id          INT NOT NULL,
    code              VARCHAR(50) NOT NULL,
    name_primary      VARCHAR(200) NOT NULL,
    name_secondary    VARCHAR(200),
    description       TEXT,
    price             DECIMAL(10,2) NOT NULL DEFAULT 0,
    price_takeaway    DECIMAL(10,2),
    vat_rate          DECIMAL(5,2) DEFAULT 17.00,
    is_active         BOOLEAN DEFAULT TRUE,
    has_choices       BOOLEAN DEFAULT FALSE,
    is_combo          BOOLEAN DEFAULT FALSE,
    is_pizza          BOOLEAN DEFAULT FALSE,
    weight_item       BOOLEAN DEFAULT FALSE,
    barcode           VARCHAR(100),
    image_url         VARCHAR(500),
    kitchen_printer   INT DEFAULT 1,
    prep_time_min     INT DEFAULT 0,
    sort_order        INT DEFAULT 0,
    created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (group_id) REFERENCES menu_groups(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS menu_choices (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    item_id         INT NOT NULL,
    name_primary    VARCHAR(200) NOT NULL,
    name_secondary  VARCHAR(200),
    extra_price     DECIMAL(8,2) DEFAULT 0,
    sort_order      INT DEFAULT 0,
    is_active       BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Option groups (e.g. "Side dish", "Toppings"): shared by many items, with mandatory / max-allowed rules
  `CREATE TABLE IF NOT EXISTS choice_groups (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    name_primary    VARCHAR(200) NOT NULL,
    name_secondary  VARCHAR(200),
    name_ar         VARCHAR(200),
    name_ru         VARCHAR(200),
    is_mandatory    BOOLEAN DEFAULT FALSE,
    max_allowed     INT DEFAULT 0,          -- 0 = no limit
    sort_order      INT DEFAULT 0,
    is_active       BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS choice_options (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    group_id        INT NOT NULL,
    name_primary    VARCHAR(200) NOT NULL,
    name_secondary  VARCHAR(200),
    name_ar         VARCHAR(200),
    name_ru         VARCHAR(200),
    extra_price     DECIMAL(8,2) DEFAULT 0,
    sort_order      INT DEFAULT 0,
    is_active       BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (group_id) REFERENCES choice_groups(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS item_choice_groups (
    item_id         INT NOT NULL,
    group_id        INT NOT NULL,
    sort_order      INT DEFAULT 0,
    PRIMARY KEY (item_id, group_id),
    FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE,
    FOREIGN KEY (group_id) REFERENCES choice_groups(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // What the kitchen has to prepare or change: one ticket row per order line event (new / change / cancel)
  `CREATE TABLE IF NOT EXISTS kitchen_tickets (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    branch_id      INT NOT NULL,
    order_id       INT NOT NULL,
    order_item_id  INT NOT NULL,
    kind           ENUM('new','change','cancel') NOT NULL,
    quantity       INT NOT NULL DEFAULT 1,
    old_choices    TEXT NULL,
    new_choices    TEXT NULL,
    notes          VARCHAR(255) NULL,
    created_by     INT NULL,
    created_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
    done_at        DATETIME NULL,
    done_by        INT NULL,
    INDEX idx_kt_open (branch_id, done_at),
    INDEX idx_kt_order (order_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS combo_components (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    combo_item_id   INT NOT NULL,
    component_item_id INT NOT NULL,
    quantity        INT DEFAULT 1,
    sort_order      INT DEFAULT 0,
    FOREIGN KEY (combo_item_id)     REFERENCES menu_items(id) ON DELETE CASCADE,
    FOREIGN KEY (component_item_id) REFERENCES menu_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Floor plan & Tables ─────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS floor_plans (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    name        VARCHAR(100) NOT NULL,
    is_active   BOOLEAN DEFAULT TRUE,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS tables (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    floor_plan_id INT NOT NULL,
    label         VARCHAR(50) NOT NULL,
    shape         ENUM('rect','circle') DEFAULT 'rect',
    pos_x         INT DEFAULT 0,
    pos_y         INT DEFAULT 0,
    width         INT DEFAULT 80,
    height        INT DEFAULT 80,
    capacity      INT DEFAULT 4,
    is_active     BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (floor_plan_id) REFERENCES floor_plans(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Orders ──────────────────────────────────────────────────────────────
  // ── Devices that run the app (admin panel: allow / block) ───────────────
  `CREATE TABLE IF NOT EXISTS devices (
    id               INT AUTO_INCREMENT PRIMARY KEY,
    branch_id        INT NOT NULL,
    device_uid       VARCHAR(64) NOT NULL,
    name             VARCHAR(100) NOT NULL,
    platform         VARCHAR(20) NOT NULL DEFAULT 'web',
    user_agent       VARCHAR(255),
    last_ip          VARCHAR(64),
    last_employee_id INT NULL,
    status           ENUM('pending','allowed','blocked') NOT NULL DEFAULT 'allowed',
    first_seen_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_seen_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_device (branch_id, device_uid),
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Migration from the legacy (Delphi) database ───────────────────────────
  `CREATE TABLE IF NOT EXISTS legacy_connection (
    branch_id          INT PRIMARY KEY,
    host               VARCHAR(255) NOT NULL,
    port               INT NOT NULL DEFAULT 3306,
    db_user            VARCHAR(100) NOT NULL,
    db_password_enc    TEXT,
    db_name            VARCHAR(100) NOT NULL,
    charset            VARCHAR(20) NOT NULL DEFAULT 'utf8',
    auto_enabled       BOOLEAN DEFAULT FALSE,
    approved_signature VARCHAR(64) NULL,
    approved_at        DATETIME NULL,
    last_state         VARCHAR(30) NULL,
    last_error         TEXT NULL,
    last_seen_at       DATETIME NULL,
    last_sync_at       DATETIME NULL,
    profile_json       LONGTEXT NULL,
    report_json        LONGTEXT NULL,
    updated_at         DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS legacy_map (
    branch_id  INT NOT NULL,
    entity     VARCHAR(30) NOT NULL,
    legacy_id  VARCHAR(100) NOT NULL,
    new_id     INT NOT NULL,
    PRIMARY KEY (branch_id, entity, legacy_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS orders (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    order_number    VARCHAR(50) NOT NULL UNIQUE,
    table_id        INT,
    employee_id     INT NOT NULL,
    status          ENUM('open','sent','paid','cancelled','void') DEFAULT 'open',
    order_type      ENUM('dine_in','takeaway','delivery','bar') DEFAULT 'dine_in',
    guest_count     INT DEFAULT 1,
    subtotal        DECIMAL(10,2) DEFAULT 0,
    discount_total  DECIMAL(10,2) DEFAULT 0,
    vat_total       DECIMAL(10,2) DEFAULT 0,
    total           DECIMAL(10,2) DEFAULT 0,
    notes           TEXT,
    opened_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    sent_at         DATETIME,
    closed_at       DATETIME,
    FOREIGN KEY (branch_id)   REFERENCES branches(id),
    FOREIGN KEY (table_id)    REFERENCES tables(id),
    FOREIGN KEY (employee_id) REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS order_items (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    order_id        INT NOT NULL,
    menu_item_id    INT NOT NULL,
    name_primary    VARCHAR(200) NOT NULL,
    name_secondary  VARCHAR(200),
    quantity        DECIMAL(8,3) NOT NULL DEFAULT 1,
    unit_price      DECIMAL(10,2) NOT NULL,
    total_price     DECIMAL(10,2) NOT NULL,
    notes           TEXT,
    is_voided       BOOLEAN DEFAULT FALSE,
    void_reason     VARCHAR(255),
    void_by         INT,
    voided_at       DATETIME,
    sent_to_kitchen BOOLEAN DEFAULT FALSE,
    sent_at         DATETIME,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id)      REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (menu_item_id)  REFERENCES menu_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS order_item_choices (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    order_item_id   INT NOT NULL,
    choice_id       INT,
    name_primary    VARCHAR(200) NOT NULL,
    extra_price     DECIMAL(8,2) DEFAULT 0,
    FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS order_discounts (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    order_id    INT NOT NULL,
    type        ENUM('percent','fixed','preset') NOT NULL,
    value       DECIMAL(8,2) NOT NULL,
    label       VARCHAR(100),
    applied_by  INT NOT NULL,
    applied_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id)   REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (applied_by) REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Payments ─────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS payments (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    order_id        INT NOT NULL,
    method          ENUM('cash','credit_card','cheque','voucher','tab_client','member_points','gift_card') NOT NULL,
    amount          DECIMAL(10,2) NOT NULL,
    reference       VARCHAR(100),
    processed_by    INT,
    processed_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id)      REFERENCES orders(id),
    FOREIGN KEY (processed_by)  REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Discounts config ─────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS discount_presets (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    name_primary    VARCHAR(100) NOT NULL,
    name_secondary  VARCHAR(100),
    type            ENUM('percent','fixed') NOT NULL,
    value           DECIMAL(8,2) NOT NULL,
    requires_manager BOOLEAN DEFAULT FALSE,
    is_active       BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Loyalty members ──────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS members (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    card_number     VARCHAR(50) UNIQUE,
    first_name      VARCHAR(100) NOT NULL,
    last_name       VARCHAR(100) NOT NULL,
    phone           VARCHAR(50),
    email           VARCHAR(255),
    points_balance  DECIMAL(10,2) DEFAULT 0,
    total_spent     DECIMAL(12,2) DEFAULT 0,
    is_active       BOOLEAN DEFAULT TRUE,
    joined_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Tab clients ──────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS tab_clients (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    name            VARCHAR(100) NOT NULL,
    phone           VARCHAR(50),
    credit_limit    DECIMAL(10,2) DEFAULT 0,
    balance         DECIMAL(10,2) DEFAULT 0,
    is_active       BOOLEAN DEFAULT TRUE,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Z Reports ────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS z_reports (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    report_number   INT NOT NULL,
    period_start    DATETIME NOT NULL,
    period_end      DATETIME NOT NULL,
    gross_sales     DECIMAL(12,2) DEFAULT 0,
    discounts       DECIMAL(12,2) DEFAULT 0,
    voids           DECIMAL(12,2) DEFAULT 0,
    net_sales       DECIMAL(12,2) DEFAULT 0,
    vat_total       DECIMAL(12,2) DEFAULT 0,
    cash_declared   DECIMAL(12,2) DEFAULT 0,
    cash_expected   DECIMAL(12,2) DEFAULT 0,
    cash_difference DECIMAL(12,2) DEFAULT 0,
    generated_by    INT NOT NULL,
    generated_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    report_data     JSON COMMENT 'Full breakdown as JSON',
    FOREIGN KEY (branch_id)    REFERENCES branches(id),
    FOREIGN KEY (generated_by) REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // ── Cash declarations (per payment method, like the Delphi XDeclaration screen) ──────
  // Rows with z_report_id NULL are "pending": entered during the current period and
  // attached to the next Z report when it is run.
  `CREATE TABLE IF NOT EXISTS declarations (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NOT NULL,
    z_report_id     INT NULL,
    method          ENUM('cash','credit_card','cheque','voucher','gift_card') NOT NULL,
    amount          DECIMAL(12,2) NOT NULL,
    declared_by     INT NOT NULL,
    declared_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (branch_id)   REFERENCES branches(id),
    FOREIGN KEY (z_report_id) REFERENCES z_reports(id),
    FOREIGN KEY (declared_by) REFERENCES employees(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

];

async function columnExists(conn: any, table: string, column: string): Promise<boolean> {
  const [rows]: any = await conn.execute(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return rows.length > 0;
}

/** Changes for databases that were created by an earlier version of this script. */
const DEMO_ITEMS: Record<string, [string, string]> = {   // code -> [Arabic, Russian] for the demo menu
  S01: ['حمص', 'Хумус'], S02: ['سلطة خضار', 'Овощной салат'], S03: ['فلافل', 'Фалафель'],
  M01: ['شنيتسل دجاج', 'Куриный шницель'], M02: ['لحم مفروم', 'Рубленая говядина'], M03: ['سمك القاروس', 'Морской окунь'], M04: ['باستا كاربونارا', 'Паста карбонара'],
  P01: ['بيتزا مارغريتا', 'Пицца Маргарита'], P02: ['بيتزا بارما', 'Пицца Парма'],
  D01: ['كعكة الشوكولاتة', 'Шоколадный торт'], D02: ['بوظة', 'Мороженое'],
  B01: ['مياه معدنية', 'Минеральная вода'], B02: ['كولا', 'Кола'], B03: ['قهوة سوداء', 'Чёрный кофе'], B04: ['كأس نبيذ أحمر', 'Бокал красного вина'],
};
const DEMO_GROUPS: Record<string, [string, string]> = {   // English name -> [Arabic, Russian]
  Starters: ['مقبلات', 'Закуски'], Mains: ['أطباق رئيسية', 'Основные блюда'], Pizzas: ['بيتزا', 'Пицца'], Desserts: ['حلويات', 'Десерты'], Beverages: ['مشروبات', 'Напитки'],
};

async function upgrades(conn: any) {
  await conn.execute(`CREATE TABLE IF NOT EXISTS shared_reports (token CHAR(32) PRIMARY KEY, branch_id INT NOT NULL, title VARCHAR(120) NOT NULL, html MEDIUMTEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS app_flags (name VARCHAR(40) PRIMARY KEY, value VARCHAR(255) NOT NULL) ENGINE=InnoDB`);
  try { await conn.execute('ALTER TABLE app_flags MODIFY value VARCHAR(255) NOT NULL'); } catch { /* already wide */ }
  // Pizza: how many slices a pizza is cut into, how an add-on on part of it is priced, and what each add-on covers on an order line
  for (const [t, col, def] of [
    ['menu_items', 'pizza_slices', 'INT NULL'], ['menu_items', 'pizza_pricing', "VARCHAR(12) NOT NULL DEFAULT 'proportional'"],
    ['choice_options', 'price_half', 'DECIMAL(8,2) NULL'], ['choice_options', 'price_quarter', 'DECIMAL(8,2) NULL'], ['choice_options', 'topping', 'VARCHAR(30) NULL'],
    ['order_item_choices', 'slices', 'VARCHAR(80) NULL'], ['order_item_choices', 'slice_total', 'INT NULL'],
  ] as [string, string, string][]) {
    if (!(await columnExists(conn, t, col))) { await conn.execute(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`); console.log(`  ↑ ${t}.${col} added`); }
  }
  // Bon printers / KDS stations. An item (or add-on) can be sent to one or more of them; each one is a tab on the KDS screen.
  await conn.execute(`CREATE TABLE IF NOT EXISTS printers (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    name        VARCHAR(100) NOT NULL,
    kind        ENUM('kds','network') NOT NULL DEFAULT 'kds',
    address     VARCHAR(100) NULL,
    is_default  BOOLEAN NOT NULL DEFAULT 0,
    is_active   BOOLEAN NOT NULL DEFAULT 1,
    sort_order  INT NOT NULL DEFAULT 0,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'kitchen_tickets', 'printer_id'))) { await conn.execute('ALTER TABLE kitchen_tickets ADD COLUMN printer_id INT NULL AFTER branch_id'); console.log('  ↑ kitchen_tickets.printer_id added'); }
  if (!(await columnExists(conn, 'kitchen_tickets', 'print_status'))) { await conn.execute("ALTER TABLE kitchen_tickets ADD COLUMN print_status VARCHAR(10) NULL, ADD COLUMN print_error VARCHAR(255) NULL"); console.log('  ↑ kitchen_tickets.print_status added'); }
  if (!(await columnExists(conn, 'printers', 'clear_after_days'))) { await conn.execute('ALTER TABLE printers ADD COLUMN clear_after_days INT NOT NULL DEFAULT 1'); console.log('  ↑ printers.clear_after_days added'); }
  if (!(await columnExists(conn, 'kitchen_tickets', 'lang'))) { await conn.execute('ALTER TABLE kitchen_tickets ADD COLUMN lang VARCHAR(5) NULL'); console.log('  ↑ kitchen_tickets.lang added'); }
  // Documents (receipt, invoice-receipt, tax invoice, delivery note) + sending them by SMS / WhatsApp
  await conn.execute(`CREATE TABLE IF NOT EXISTS documents (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    branch_id     INT NOT NULL,
    doc_type      VARCHAR(20) NOT NULL,
    seq           INT NOT NULL,
    order_id      INT NOT NULL,
    customer_name VARCHAR(150) NULL,
    customer_tax_id VARCHAR(30) NULL,
    customer_phone VARCHAR(30) NULL,
    total         DECIMAL(10,2) NOT NULL DEFAULT 0,
    lang          VARCHAR(5) NOT NULL DEFAULT 'he',
    token         CHAR(32) NOT NULL,
    alloc_status  VARCHAR(20) NOT NULL DEFAULT 'none',
    alloc_number  VARCHAR(40) NULL,
    snapshot      LONGTEXT NOT NULL,
    created_by    INT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_doc_no (branch_id, doc_type, seq),
    UNIQUE KEY uq_doc_token (token),
    KEY ix_doc_order (order_id),
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Documents: the original (מקור) goes out once in the document's life; every later print is a copy (העתק)
  if (!(await columnExists(conn, 'documents', 'original_printed_at'))) {
    await conn.execute('ALTER TABLE documents ADD COLUMN original_printed_at DATETIME NULL');
    await conn.execute('UPDATE documents SET original_printed_at = created_at');   // documents from before this change already went out once
    console.log('  ↑ documents.original_printed_at added');
  }
  await conn.execute(`CREATE TABLE IF NOT EXISTS document_settings (
    branch_id  INT NOT NULL,
    doc_type   VARCHAR(20) NOT NULL,
    enabled    TINYINT(1) NOT NULL DEFAULT 1,
    printer_id INT NULL,
    auto_print TINYINT(1) NOT NULL DEFAULT 0,
    copies     INT NOT NULL DEFAULT 1,
    start_no   INT NOT NULL DEFAULT 1,
    PRIMARY KEY (branch_id, doc_type)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS document_terminal_printers (
    branch_id   INT NOT NULL,
    terminal_id INT NOT NULL,
    doc_type    VARCHAR(20) NOT NULL,
    printer_id  INT NOT NULL,
    PRIMARY KEY (branch_id, terminal_id, doc_type)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS document_messages (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    document_id INT NOT NULL,
    channel     VARCHAR(10) NOT NULL,
    phone       VARCHAR(30) NOT NULL,
    status      VARCHAR(10) NOT NULL,
    response    VARCHAR(500) NULL,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY ix_dm_doc (document_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Delivery / take-away: zones with a fee, couriers, the delivery data of an order, and the phone book of callers (their addresses come from earlier orders).
  await conn.execute(`CREATE TABLE IF NOT EXISTS delivery_zones (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, name VARCHAR(80) NOT NULL, fee DECIMAL(8,2) NOT NULL DEFAULT 0, min_order DECIMAL(8,2) NOT NULL DEFAULT 0,
    eta_minutes INT NOT NULL DEFAULT 45, is_active TINYINT(1) NOT NULL DEFAULT 1, sort_order INT NOT NULL DEFAULT 0, KEY ix_dz_branch (branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS couriers (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, name VARCHAR(80) NOT NULL, phone VARCHAR(30) NULL, is_active TINYINT(1) NOT NULL DEFAULT 1, KEY ix_co_branch (branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS order_delivery (
    order_id INT NOT NULL PRIMARY KEY, branch_id INT NOT NULL,
    kind VARCHAR(10) NOT NULL DEFAULT 'delivery',                    -- delivery | takeaway
    source VARCHAR(30) NOT NULL DEFAULT 'phone',                     -- phone | counter | wolt | 10bis | mishloha | site:<name> ...
    external_id VARCHAR(80) NULL,                                    -- the platform's own order number
    contact_name VARCHAR(100) NULL, phone VARCHAR(30) NULL, address VARCHAR(200) NULL, city VARCHAR(80) NULL, floor_notes VARCHAR(200) NULL,
    zone_id INT NULL, fee DECIMAL(8,2) NOT NULL DEFAULT 0, fee_item_id INT NULL,
    promised_at DATETIME NULL, courier_id INT NULL, courier_kind VARCHAR(10) NOT NULL DEFAULT 'own',   -- own | platform
    pay_mode VARCHAR(20) NOT NULL DEFAULT 'at_door',                 -- prepaid | card_now | at_door (cash or card when the courier arrives)
    status VARCHAR(12) NOT NULL DEFAULT 'new',                       -- new | accepted | ready | out | delivered | cancelled
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, out_at DATETIME NULL, delivered_at DATETIME NULL,
    KEY ix_od_branch (branch_id, status), KEY ix_od_phone (branch_id, phone), UNIQUE KEY ux_od_ext (branch_id, source, external_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Orders that arrive from outside (Wolt, 10bis, Mishloha, a customer's own site…): one source row per provider, the item mapping, and a log of what arrived.
  await conn.execute(`CREATE TABLE IF NOT EXISTS delivery_sources (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, code VARCHAR(30) NOT NULL, name VARCHAR(60) NOT NULL, enabled TINYINT(1) NOT NULL DEFAULT 1, auto_accept TINYINT(1) NOT NULL DEFAULT 0,
    key_hash CHAR(64) NULL, key_tail CHAR(4) NULL, config TEXT NULL, UNIQUE KEY ux_ds (branch_id, code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS delivery_item_map (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, source_code VARCHAR(30) NOT NULL, ext_item_id VARCHAR(80) NOT NULL, ext_name VARCHAR(150) NULL, menu_item_id INT NULL, seen INT NOT NULL DEFAULT 1,
    UNIQUE KEY ux_dim (branch_id, source_code, ext_item_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inbound_orders (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, source_code VARCHAR(30) NOT NULL, external_id VARCHAR(80) NOT NULL, payload MEDIUMTEXT NULL, status VARCHAR(10) NOT NULL DEFAULT 'received',
    order_id INT NULL, error VARCHAR(250) NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, KEY ix_io (branch_id, source_code, external_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Card (credit) payment terminals — PAX / Verifone / … — and every card payment made through them. Never stores a card number or CVV: only last4, brand, approval data.
  await conn.execute(`CREATE TABLE IF NOT EXISTS card_terminals (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    name        VARCHAR(80) NOT NULL,
    provider    VARCHAR(40) NOT NULL,
    config      TEXT NULL,
    is_active   TINYINT(1) NOT NULL DEFAULT 1,
    sort_order  INT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Gifts and compensations: the log (what was given, why, by whom) and what waits for the customer's next order
  await conn.execute(`CREATE TABLE IF NOT EXISTS compensations (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, order_id INT NULL, phone VARCHAR(20) NULL,
    kind ENUM('discount','gift_item','credit','next_item') NOT NULL, value DECIMAL(10,2) NOT NULL DEFAULT 0, menu_item_id INT NULL,
    reason VARCHAR(40) NOT NULL, note VARCHAR(200) NULL, employee_id INT NULL, manager_ok TINYINT(1) NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY ix_comp_branch (branch_id, created_at), KEY ix_comp_phone (branch_id, phone)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS customer_credits (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, phone VARCHAR(20) NOT NULL, kind ENUM('credit','item') NOT NULL,
    amount DECIMAL(10,2) NOT NULL DEFAULT 0, menu_item_id INT NULL, reason VARCHAR(40) NOT NULL, comp_id INT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATE NULL, used_order_id INT NULL, used_at DATETIME NULL, KEY ix_cr_phone (branch_id, phone, used_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  try { await conn.execute('ALTER TABLE branches ADD COLUMN comp_limit DECIMAL(8,2) NOT NULL DEFAULT 50'); } catch { /* already there */ }
  // Saved cards of phone customers: ONLY the processor's token + last 4 + brand (never the number, expiry or CVV)
  await conn.execute(`CREATE TABLE IF NOT EXISTS customer_cards (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, phone VARCHAR(20) NOT NULL, terminal_id INT NOT NULL, provider VARCHAR(40) NOT NULL,
    token VARCHAR(160) NOT NULL, last4 CHAR(4) NOT NULL, brand VARCHAR(30) NULL, created_by INT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, last_used_at DATETIME NULL,
    UNIQUE KEY ux_cc (branch_id, phone, terminal_id, token), KEY ix_cc_phone (branch_id, phone)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Shva: the TranRecord of every approved phone charge, kept AES-encrypted until it is deposited (never card data)
  await conn.execute(`CREATE TABLE IF NOT EXISTS shva_trans (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    branch_id       INT NULL,
    terminal_id     INT NULL,
    card_payment_id INT NULL,
    tran_enc        MEDIUMTEXT NOT NULL,
    status          ENUM('pending','sent','bad') NOT NULL DEFAULT 'pending',
    ref_number      VARCHAR(40) NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         DATETIME NULL,
    INDEX idx_shva_pending (terminal_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS card_agent_jobs (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    branch_id    INT NOT NULL,
    terminal_id  INT NOT NULL,
    card_payment_id INT NULL,
    kind         VARCHAR(20) NOT NULL,
    payload      TEXT NOT NULL,
    status       ENUM('queued','taken','done','failed','expired') NOT NULL DEFAULT 'queued',
    result       TEXT NULL,
    created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    taken_at     DATETIME NULL,
    done_at      DATETIME NULL,
    INDEX idx_caj_terminal (terminal_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS card_payments (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    branch_id    INT NOT NULL,
    order_id     INT NOT NULL,
    payment_id   INT NULL,
    terminal_id  INT NULL,
    provider     VARCHAR(40) NOT NULL,
    status       ENUM('pending','approved','declined','cancelled','error') NOT NULL DEFAULT 'pending',
    amount       DECIMAL(10,2) NOT NULL,
    txn_id       VARCHAR(80) NULL,
    auth_code    VARCHAR(40) NULL,
    last4        CHAR(4) NULL,
    brand        VARCHAR(30) NULL,
    installments INT NOT NULL DEFAULT 1,
    message      VARCHAR(255) NULL,
    is_test      TINYINT(1) NOT NULL DEFAULT 0,
    created_by   INT NULL,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_cp_order (order_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const [col, def] of [['slip', 'MEDIUMTEXT NULL'], ['slip_token', 'CHAR(32) NULL'], ['auto_slip', 'VARCHAR(10) NULL'], ['keyed', 'TINYINT(1) NOT NULL DEFAULT 0']] as [string, string][]) {
    if (!(await columnExists(conn, 'card_payments', col))) { await conn.execute(`ALTER TABLE card_payments ADD COLUMN ${col} ${def}`); console.log(`  ↑ card_payments.${col} added`); }
  }
  // a charge whose answer never arrived is 'unknown' (the card may have been charged): it blocks a blind second try
  { const [r]: any = await conn.execute("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'card_payments' AND COLUMN_NAME = 'status'");
    if (r[0] && !String(r[0].t).includes("'unknown'")) { await conn.execute("ALTER TABLE card_payments MODIFY COLUMN status ENUM('pending','approved','declined','cancelled','error','unknown') NOT NULL DEFAULT 'pending'"); console.log("  ↑ card_payments.status: unknown added"); } }
  // Shva: what a reversal (cancel before the nightly deposit) needs from the original approval, and the two new states
  { const [r]: any = await conn.execute("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shva_trans' AND COLUMN_NAME = 'status'");
    if (r[0] && !String(r[0].t).includes("'hold'")) { await conn.execute("ALTER TABLE shva_trans MODIFY COLUMN status ENUM('pending','sent','bad','hold','cancelled') NOT NULL DEFAULT 'pending'"); console.log("  ↑ shva_trans.status: hold, cancelled added"); } }
  for (const [col, def] of [['uid', 'VARCHAR(40) NULL'], ['rrn', 'VARCHAR(30) NULL'], ['auth_manpik', 'VARCHAR(12) NULL'], ['auth_code_manpik', 'VARCHAR(4) NULL'], ['amount_agorot', 'INT NULL'], ['credit_terms', 'VARCHAR(2) NULL'], ['tran_type', 'VARCHAR(2) NULL']] as [string, string][]) {
    if (!(await columnExists(conn, 'shva_trans', col))) { await conn.execute(`ALTER TABLE shva_trans ADD COLUMN ${col} ${def}`); console.log(`  ↑ shva_trans.${col} added`); }
  }
  await conn.execute(`CREATE TABLE IF NOT EXISTS ai_settings (
    branch_id INT NOT NULL PRIMARY KEY,
    is_on     TINYINT(1) NOT NULL DEFAULT 1,
    api_key   VARCHAR(300) NULL,
    model     VARCHAR(60) NOT NULL DEFAULT 'claude-sonnet-5-5'
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS messaging_settings (
    branch_id   INT NOT NULL PRIMARY KEY,
    base_url    VARCHAR(200) NOT NULL DEFAULT 'https://ui-api.pulseem.com',
    auth_header VARCHAR(60)  NOT NULL DEFAULT 'APIKey',
    api_key     VARCHAR(300) NULL,
    username    VARCHAR(100) NULL,
    password    VARCHAR(100) NULL,
    sender      VARCHAR(40)  NULL,
    sms_on      TINYINT(1) NOT NULL DEFAULT 0,
    sms_path    VARCHAR(200) NOT NULL DEFAULT '/api/v1/SmsApi/SendSms',
    sms_body    TEXT NULL,
    wa_on       TINYINT(1) NOT NULL DEFAULT 0,
    wa_path     VARCHAR(200) NULL,
    wa_body     TEXT NULL,
    public_url  VARCHAR(200) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'messaging_settings', 'wa_from'))) {
    await conn.execute('ALTER TABLE messaging_settings ADD COLUMN wa_from VARCHAR(40) NULL');
    // the first Pulseem defaults were wrong (flat body, ui-api host): move any saved copy of them to the real Direct Send API format
    await conn.execute("UPDATE messaging_settings SET base_url = 'https://api.pulseem.com' WHERE base_url = 'https://ui-api.pulseem.com'");
    await conn.execute("UPDATE messaging_settings SET sms_body = NULL WHERE sms_body LIKE '{\"sendId\":\"{{ref}}\",\"isAsync\":false,\"fromNumber%'");
    console.log('  ↑ Pulseem settings moved to the Direct Send API format');
  }
  if (!(await columnExists(conn, 'branches', 'legal_name'))) { await conn.execute('ALTER TABLE branches ADD COLUMN legal_name VARCHAR(150) NULL, ADD COLUMN email VARCHAR(120) NULL, ADD COLUMN doc_footer VARCHAR(255) NULL'); console.log('  ↑ branches legal details added (fill them in Back Office → Documents)'); }
  // VAT: a rate history (Israel changes it every few years) and, per dish, a SHARE of that rate (100 = full, 50 = half, 0 = exempt)
  await conn.execute(`CREATE TABLE IF NOT EXISTS vat_rates (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    branch_id      INT NOT NULL,
    effective_from DATE NOT NULL,
    percent        DECIMAL(5,2) NOT NULL,
    UNIQUE KEY uq_vat_branch_from (branch_id, effective_from),
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  {
    const [bs]: any = await conn.execute('SELECT id, vat_rate FROM branches');
    for (const b of bs) {
      const [has]: any = await conn.execute('SELECT 1 FROM vat_rates WHERE branch_id = ? LIMIT 1', [b.id]);
      if (has.length) continue;
      await conn.execute("INSERT INTO vat_rates (branch_id, effective_from, percent) VALUES (?, '2000-01-01', ?)", [b.id, b.vat_rate ?? 17]);
      if (Number(b.vat_rate ?? 17) === 17) await conn.execute("INSERT INTO vat_rates (branch_id, effective_from, percent) VALUES (?, '2025-01-01', 18)", [b.id]);     // Israel: 17% → 18% on 1.1.2025
      console.log(`  ↑ VAT rates created for branch ${b.id} (check them in Back Office → Settings)`);
    }
  }
  if (!(await columnExists(conn, 'menu_items', 'vat_share'))) {
    await conn.execute('ALTER TABLE menu_items ADD COLUMN vat_share DECIMAL(5,2) NOT NULL DEFAULT 100');
    await conn.execute('UPDATE menu_items SET vat_share = CASE WHEN vat_rate = 0 THEN 0 ELSE 100 END');
    await conn.execute(`UPDATE menu_items mi JOIN menu_groups mg ON mg.id = mi.group_id
      SET mi.vat_rate = ROUND((SELECT percent FROM vat_rates v WHERE v.branch_id = mg.branch_id AND v.effective_from <= CURDATE() ORDER BY v.effective_from DESC LIMIT 1) * mi.vat_share / 100, 2)
      WHERE EXISTS (SELECT 1 FROM vat_rates v WHERE v.branch_id = mg.branch_id)`);
    console.log('  ↑ menu_items.vat_share added (100 = full VAT, 50 = half, 0 = exempt)');
  }
  if (!(await columnExists(conn, 'menu_groups', 'parent_id'))) { await conn.execute('ALTER TABLE menu_groups ADD COLUMN parent_id INT NULL, ADD INDEX idx_menu_groups_parent (parent_id)'); console.log('  ↑ menu_groups.parent_id added (groups can contain sub-groups)'); }
  if (!(await columnExists(conn, 'devices', 'serial'))) { await conn.execute("ALTER TABLE devices ADD COLUMN serial VARCHAR(80) NULL, ADD COLUMN android_id VARCHAR(64) NULL, ADD COLUMN model VARCHAR(100) NULL, ADD INDEX idx_devices_serial (branch_id, serial), ADD INDEX idx_devices_android (branch_id, android_id)"); console.log('  ↑ devices.serial / android_id / model added (a terminal keeps its record after a reinstall)'); }
  if (!(await columnExists(conn, 'branches', 'rounding_step'))) { await conn.execute('ALTER TABLE branches ADD COLUMN rounding_step DECIMAL(4,2) NOT NULL DEFAULT 0.01'); console.log('  ↑ branches.rounding_step added (round the bill to 0.10 / 0.50 / 1.00)'); }
  // Tables: snooker / billiard tables are charged by the hour and have a light above them (BTicino MyHome / OpenWebNet gateway)
  for (const [col, ddl] of [['kind', "VARCHAR(12) NOT NULL DEFAULT 'regular'"], ['hourly_rate', 'DECIMAL(8,2) NOT NULL DEFAULT 0'], ['light_where', 'VARCHAR(20) NULL'],
                            ['light_on', 'TINYINT(1) NOT NULL DEFAULT 0'], ['step_min', 'INT NOT NULL DEFAULT 1'], ['min_min', 'INT NOT NULL DEFAULT 0'], ['rotation', 'INT NOT NULL DEFAULT 0']] as const) {
    if (!(await columnExists(conn, 'tables', col))) { await conn.execute(`ALTER TABLE tables ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ tables.${col} added`); }
  }
  await conn.execute(`CREATE TABLE IF NOT EXISTS table_sessions (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    branch_id     INT NOT NULL,
    table_id      INT NOT NULL,
    order_id      INT NOT NULL,
    started_at    DATETIME NOT NULL,
    ended_at      DATETIME NULL,
    hourly_rate   DECIMAL(8,2) NOT NULL,
    step_min      INT NOT NULL DEFAULT 1,
    min_min       INT NOT NULL DEFAULT 0,
    minutes       INT NULL,
    amount        DECIMAL(10,2) NULL,
    order_item_id INT NULL,
    started_by    INT NULL,
    INDEX idx_ts_table (table_id, ended_at),
    INDEX idx_ts_order (order_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Price lists for snooker tables: a rate per range of hours on chosen days of the week; copied, edited and attached to tables
  await conn.execute(`CREATE TABLE IF NOT EXISTS snooker_pricelists (
    id        INT AUTO_INCREMENT PRIMARY KEY,
    branch_id INT NOT NULL,
    name      VARCHAR(80) NOT NULL,
    INDEX idx_spl_branch (branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS snooker_price_rows (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    pricelist_id INT NOT NULL,
    days         VARCHAR(7) NOT NULL,          -- digits 0..6, 0 = Sunday
    from_min     INT NOT NULL,                 -- minutes after midnight
    to_min       INT NOT NULL,                 -- to <= from means "past midnight"
    hourly_rate  DECIMAL(8,2) NOT NULL,
    INDEX idx_spr_list (pricelist_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const [tb, col, ddl] of [['snooker_pricelists', 'min_price', 'DECIMAL(8,2) NOT NULL DEFAULT 0'], ['snooker_pricelists', 'grace_min', 'INT NOT NULL DEFAULT 0'], ['orders', 'pricelist_id', 'INT NULL']] as const) {
    if (!(await columnExists(conn, tb, col))) { await conn.execute(`ALTER TABLE ${tb} ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ ${tb}.${col} added`); }
  }
  if (!(await columnExists(conn, 'tables', 'pricelist_id'))) { await conn.execute('ALTER TABLE tables ADD COLUMN pricelist_id INT NULL'); console.log('  ↑ tables.pricelist_id added'); }
  // A game can be suspended: the clock (and the price) stops until it is resumed
  await conn.execute(`CREATE TABLE IF NOT EXISTS table_session_pauses (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    session_id INT NOT NULL,
    started_at DATETIME NOT NULL,
    ended_at   DATETIME NULL,
    INDEX idx_tsp_session (session_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS light_settings (
    branch_id  INT NOT NULL PRIMARY KEY,
    enabled    TINYINT(1) NOT NULL DEFAULT 0,
    host       VARCHAR(150) NULL,
    port       INT NOT NULL DEFAULT 20000,
    password   VARCHAR(40) NULL,
    who        VARCHAR(4) NOT NULL DEFAULT '1',
    auto_light TINYINT(1) NOT NULL DEFAULT 1
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Floor plan look: zone colour + pattern, and "decor" objects (chairs, plants, walls, doors…) that are stored as non-table rows of `tables`
  for (const [col, ddl] of [['deco', 'VARCHAR(20) NULL'], ['color', 'VARCHAR(9) NULL']] as const) {
    if (!(await columnExists(conn, 'tables', col))) { await conn.execute(`ALTER TABLE tables ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ tables.${col} added`); }
  }
  for (const [col, ddl] of [['bg_color', 'VARCHAR(9) NULL'], ['pattern', "VARCHAR(12) NOT NULL DEFAULT 'dots'"]] as const) {
    if (!(await columnExists(conn, 'floor_plans', col))) { await conn.execute(`ALTER TABLE floor_plans ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ floor_plans.${col} added`); }
  }
  // A weight item can be priced per 100 g instead of per kilogram (order lines keep the per-kilogram price)
  if (!(await columnExists(conn, 'menu_items', 'weight_per100'))) { await conn.execute('ALTER TABLE menu_items ADD COLUMN weight_per100 TINYINT(1) NOT NULL DEFAULT 0'); console.log('  ↑ menu_items.weight_per100 added'); }
  // Email sending (SMTP) next to SMS / WhatsApp, and the customer statements that were sent (a link to each, frozen as sent)
  for (const [col, ddl] of [['mail_on', 'TINYINT(1) NOT NULL DEFAULT 0'], ['smtp_host', 'VARCHAR(150) NULL'], ['smtp_port', 'INT NOT NULL DEFAULT 587'], ['smtp_secure', 'TINYINT(1) NOT NULL DEFAULT 0'],
                            ['smtp_user', 'VARCHAR(150) NULL'], ['smtp_pass', 'VARCHAR(200) NULL'], ['mail_from', 'VARCHAR(150) NULL']] as const) {
    if (!(await columnExists(conn, 'messaging_settings', col))) { await conn.execute(`ALTER TABLE messaging_settings ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ messaging_settings.${col} added`); }
  }
  // Publishing pages (statements) to a website folder over FTP/FTPS, so a message can carry a link without the app itself being on the internet
  for (const [col, ddl] of [['ftp_on', 'TINYINT(1) NOT NULL DEFAULT 0'], ['ftp_host', 'VARCHAR(150) NULL'], ['ftp_port', 'INT NOT NULL DEFAULT 21'], ['ftp_secure', 'TINYINT(1) NOT NULL DEFAULT 0'], ['ftp_self_signed', 'TINYINT(1) NOT NULL DEFAULT 0'],
                            ['ftp_user', 'VARCHAR(150) NULL'], ['ftp_pass', 'VARCHAR(200) NULL'], ['ftp_dir', 'VARCHAR(200) NULL'], ['ftp_url', 'VARCHAR(200) NULL'], ['ftp_keep_days', 'INT NOT NULL DEFAULT 14']] as const) {
    if (!(await columnExists(conn, 'messaging_settings', col))) { await conn.execute(`ALTER TABLE messaging_settings ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ messaging_settings.${col} added`); }
  }
  await conn.execute(`CREATE TABLE IF NOT EXISTS customer_statements (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    customer_id INT NOT NULL,
    token       CHAR(32) NOT NULL,
    snapshot    LONGTEXT NOT NULL,
    created_by  INT NULL,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_stmt_token (token),
    KEY ix_stmt_customer (customer_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Customers on account (הקפה): a customer file, a ledger of everything he owes / paid, and the links to the documents
  for (const [col, ddl] of [['tax_id', 'VARCHAR(30) NULL'], ['address', 'VARCHAR(200) NULL'], ['email', 'VARCHAR(120) NULL'], ['notes', 'VARCHAR(255) NULL'],
                            ['doc_mode', "VARCHAR(20) NOT NULL DEFAULT 'delivery_note'"], ['lang', "VARCHAR(5) NOT NULL DEFAULT 'he'"], ['platform', 'VARCHAR(20) NULL']] as const) {
    if (!(await columnExists(conn, 'tab_clients', col))) { await conn.execute(`ALTER TABLE tab_clients ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ tab_clients.${col} added`); }
  }
  // Terminals with a built-in scale (scale terminals): which model, and how the serial port is set
  for (const [col, ddl] of [['is_scale', 'TINYINT(1) NOT NULL DEFAULT 0'], ['scale_model', 'VARCHAR(40) NULL'], ['scale_port', 'VARCHAR(60) NULL'], ['scale_baud', 'INT NULL'],
                            ['scale_format', "VARCHAR(10) NOT NULL DEFAULT '8none'"], ['scale_query', 'VARCHAR(60) NULL'], ['scale_tare_cmd', 'VARCHAR(60) NULL'], ['scale_zero_cmd', 'VARCHAR(60) NULL'],
                            ['scale_connection', "VARCHAR(10) NOT NULL DEFAULT 'builtin'"], ['scale_stop_bits', 'TINYINT NOT NULL DEFAULT 1'], ['scale_flow', "VARCHAR(10) NOT NULL DEFAULT 'none'"], ['scale_usb', 'VARCHAR(20) NULL']] as const) {
    if (!(await columnExists(conn, 'terminals', col))) { await conn.execute(`ALTER TABLE terminals ADD COLUMN ${col} ${ddl}`); console.log(`  ↑ terminals.${col} added`); }
  }
  await conn.execute(`CREATE TABLE IF NOT EXISTS customer_groups (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    branch_id  INT NOT NULL,
    name       VARCHAR(100) NOT NULL,
    name2      VARCHAR(100) NULL,
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    KEY ix_cg_branch (branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'tab_clients', 'group_id'))) { await conn.execute('ALTER TABLE tab_clients ADD COLUMN group_id INT NULL'); console.log('  ↑ tab_clients.group_id added'); }
  await conn.execute(`CREATE TABLE IF NOT EXISTS customer_ledger (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    branch_id     INT NOT NULL,
    customer_id   INT NOT NULL,
    kind          VARCHAR(10) NOT NULL,              -- charge (customer owes more) | payment (customer paid) | adjust
    doc_type      VARCHAR(20) NULL,                  -- charge: delivery_note | invoice ; payment: receipt | invoice_receipt
    document_id   INT NULL,                          -- the document issued for this line
    order_id      INT NULL,
    invoice_id    INT NULL,                          -- delivery note that was grouped into this invoice (document id)
    amount        DECIMAL(12,2) NOT NULL,            -- signed: + owes, - paid
    paid_amount   DECIMAL(12,2) NOT NULL DEFAULT 0,  -- charge: how much of it is already paid
    method        VARCHAR(20) NULL,
    note          VARCHAR(255) NULL,
    z_report_id   INT NULL,
    created_by    INT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY ix_cl_customer (customer_id, id),
    KEY ix_cl_z (branch_id, z_report_id),
    KEY ix_cl_order (order_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'payments', 'customer_id'))) { await conn.execute('ALTER TABLE payments ADD COLUMN customer_id INT NULL'); console.log('  ↑ payments.customer_id added'); }
  await conn.execute(`CREATE TABLE IF NOT EXISTS ops_alert_settings (
    id INT PRIMARY KEY, enabled TINYINT(1) NOT NULL DEFAULT 0, phones VARCHAR(255) NOT NULL DEFAULT '',
    fail_count INT NOT NULL DEFAULT 3, fail_window_min INT NOT NULL DEFAULT 10, relay_grace_min INT NOT NULL DEFAULT 3, repeat_min INT NOT NULL DEFAULT 120,
    relay_last_seen DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS ops_alerts (
    id INT AUTO_INCREMENT PRIMARY KEY, alert_key VARCHAR(160) NOT NULL, branch_id INT NULL, kind VARCHAR(20) NOT NULL, title VARCHAR(120) NOT NULL, detail TEXT NULL,
    opened_at DATETIME DEFAULT CURRENT_TIMESTAMP, last_sent_at DATETIME NULL, resolved_at DATETIME NULL, repeats INT NOT NULL DEFAULT 0, send_response VARCHAR(255) NULL,
    KEY ix_ops_key (alert_key, resolved_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'documents', 'customer_id'))) { await conn.execute('ALTER TABLE documents ADD COLUMN customer_id INT NULL, ADD KEY ix_doc_customer (customer_id)'); console.log('  ↑ documents.customer_id added'); }
  if (!(await columnExists(conn, 'orders', 'rounding_total'))) { await conn.execute('ALTER TABLE orders ADD COLUMN rounding_total DECIMAL(10,2) NOT NULL DEFAULT 0'); console.log('  ↑ orders.rounding_total added'); }
  if (!(await columnExists(conn, 'menu_groups', 'vat_share'))) { await conn.execute('ALTER TABLE menu_groups ADD COLUMN vat_share DECIMAL(5,2) NULL'); console.log('  ↑ menu_groups.vat_share added'); }
  // General ("open") items have no menu item, and each line remembers its own VAT rate (0 = exempt: vegetables, fruit…)
  { const [c]: any = await conn.execute("SELECT IS_NULLABLE AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'order_items' AND column_name = 'menu_item_id'");
    if (c.length && c[0].n === 'NO') { await conn.execute('ALTER TABLE order_items MODIFY menu_item_id INT NULL'); console.log('  ↑ order_items.menu_item_id may be empty (general items)'); } }
  if (!(await columnExists(conn, 'order_items', 'vat_rate'))) { await conn.execute('ALTER TABLE order_items ADD COLUMN vat_rate DECIMAL(5,2) NULL'); console.log('  ↑ order_items.vat_rate added'); }
  if (!(await columnExists(conn, 'orders', 'seq'))) { await conn.execute('ALTER TABLE orders ADD COLUMN seq INT NULL AFTER order_number'); console.log('  ↑ orders.seq added (the visible order number)'); }
  // Every order gets its own number (1, 2, 3… per branch, never restarting). The first time, all orders are numbered in the order they were opened.
  {
    const [ix]: any = await conn.execute("SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'orders' AND index_name = 'uq_orders_branch_seq' LIMIT 1");
    const [brs2]: any = await conn.execute('SELECT id FROM branches');
    for (const b of brs2) {
      if (!ix.length) {
        await conn.query('SET @n := 0'); await conn.execute('UPDATE orders SET seq = (@n := @n + 1) WHERE branch_id = ? ORDER BY id', [b.id]);
        console.log('  ↑ orders numbered by the time they were opened (branch ' + b.id + ')');
      } else {
        const [nul]: any = await conn.execute('SELECT COUNT(*) AS c FROM orders WHERE branch_id = ? AND seq IS NULL', [b.id]);
        if (Number(nul[0].c) > 0) {
          await conn.query('SET @n := (SELECT COALESCE(MAX(seq), 0) FROM orders WHERE branch_id = ' + Number(b.id) + ')');
          await conn.execute('UPDATE orders SET seq = (@n := @n + 1) WHERE branch_id = ? AND seq IS NULL ORDER BY id', [b.id]);
          console.log(`  ↑ ${nul[0].c} orders numbered (branch ${b.id})`);
        }
      }
    }
    if (!ix.length) { try { await conn.execute('ALTER TABLE orders ADD UNIQUE INDEX uq_orders_branch_seq (branch_id, seq)'); console.log('  ↑ orders: unique number per branch'); } catch (e: any) { console.warn('  ! could not add unique index on orders.seq: ' + e.message); } }
  }
  if (!(await columnExists(conn, 'printers', 'lang'))) { await conn.execute('ALTER TABLE printers ADD COLUMN lang VARCHAR(5) NULL'); console.log('  ↑ printers.lang added (NULL = bon in the language of the app that sent it)'); }
  if (!(await columnExists(conn, 'printers', 'paper_dots'))) { await conn.execute('ALTER TABLE printers ADD COLUMN paper_dots INT NOT NULL DEFAULT 576'); console.log('  ↑ printers.paper_dots added (576 = 80 mm paper)'); }
  // every branch gets one default station, so a new item always has somewhere to go
  const [brs]: any = await conn.execute('SELECT b.id FROM branches b WHERE NOT EXISTS (SELECT 1 FROM printers p WHERE p.branch_id = b.id)');
  for (const b of brs) { await conn.execute("INSERT INTO printers (branch_id, name, kind, is_default) VALUES (?, 'Kitchen', 'kds', 1)", [b.id]); console.log('  ↑ default printer "Kitchen" created'); }
  // Print functions (Kitchen, Bar…): what an item / add-on / group points to. A function prints on one or more printers (= KDS tabs),
  // possibly different ones for each terminal (function_printers.terminal_id NULL = every terminal).
  await conn.execute(`CREATE TABLE IF NOT EXISTS print_functions (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    branch_id      INT NOT NULL,
    name           VARCHAR(100) NOT NULL,
    name_secondary VARCHAR(100) NULL,
    is_default     BOOLEAN NOT NULL DEFAULT 0,
    is_active      BOOLEAN NOT NULL DEFAULT 1,
    sort_order     INT NOT NULL DEFAULT 0,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS function_printers (
    id           INT AUTO_INCREMENT PRIMARY KEY,
    function_id  INT NOT NULL,
    terminal_id  INT NULL,
    printer_id   INT NOT NULL,
    sort_order   INT NOT NULL DEFAULT 0,
    FOREIGN KEY (function_id) REFERENCES print_functions(id) ON DELETE CASCADE,
    FOREIGN KEY (printer_id)  REFERENCES printers(id) ON DELETE CASCADE,
    FOREIGN KEY (terminal_id) REFERENCES terminals(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS item_print_functions (
    item_id INT NOT NULL, function_id INT NOT NULL, PRIMARY KEY (item_id, function_id),
    FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE, FOREIGN KEY (function_id) REFERENCES print_functions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS option_print_functions (
    option_id INT NOT NULL, function_id INT NOT NULL, PRIMARY KEY (option_id, function_id),
    FOREIGN KEY (option_id) REFERENCES choice_options(id) ON DELETE CASCADE, FOREIGN KEY (function_id) REFERENCES print_functions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS group_print_functions (
    group_id INT NOT NULL, function_id INT NOT NULL, PRIMARY KEY (group_id, function_id),
    FOREIGN KEY (group_id) REFERENCES menu_groups(id) ON DELETE CASCADE, FOREIGN KEY (function_id) REFERENCES print_functions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'orders', 'terminal_id'))) { await conn.execute('ALTER TABLE orders ADD COLUMN terminal_id INT NULL'); console.log('  ↑ orders.terminal_id added'); }
  // first version of this feature routed items straight to printers: turn each of those printers into a function + keep the routing
  const tableExists = async (t: string) => (await conn.execute('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [t]))[0].length > 0;
  const [[fnCount]]: any = await conn.execute('SELECT COUNT(*) AS n FROM print_functions');
  if (Number(fnCount.n) === 0) {
    await conn.execute('INSERT INTO print_functions (id, branch_id, name, is_default, is_active, sort_order) SELECT id, branch_id, name, is_default, is_active, sort_order FROM printers');
    await conn.execute('INSERT INTO function_printers (function_id, terminal_id, printer_id) SELECT id, NULL, id FROM printers');
    for (const [old, nw, col, oc] of [['menu_item_printers', 'item_print_functions', 'item_id', 'item_id'], ['choice_option_printers', 'option_print_functions', 'option_id', 'option_id'], ['menu_group_printers', 'group_print_functions', 'group_id', 'group_id']]) {
      if (await tableExists(old)) await conn.execute(`INSERT IGNORE INTO ${nw} (${col}, function_id) SELECT ${oc}, printer_id FROM ${old}`);
    }
    console.log('  ↑ print functions created from the stations');
  }
  for (const old of ['menu_item_printers', 'choice_option_printers', 'menu_group_printers']) if (await tableExists(old)) await conn.execute(`DROP TABLE ${old}`);
  // Tip buttons shown in the Pay window (the legacy tips_values table is imported here)
  await conn.execute(`CREATE TABLE IF NOT EXISTS tip_values (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    branch_id   INT NOT NULL,
    type        ENUM('percent','fixed') NOT NULL DEFAULT 'percent',
    value       DECIMAL(8,2) NOT NULL,
    sort_order  INT NOT NULL DEFAULT 0,
    is_active   BOOLEAN NOT NULL DEFAULT 1,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // How tips are shared: the waiter of the order keeps server_percent; the rest is a pool shared by the pool roles that worked in the period
  await conn.execute(`CREATE TABLE IF NOT EXISTS tip_settings (
    branch_id       INT PRIMARY KEY,
    server_percent  DECIMAL(5,2) NOT NULL DEFAULT 100,
    pool_roles      VARCHAR(100) NOT NULL DEFAULT '',
    pool_method     ENUM('hours','equal') NOT NULL DEFAULT 'hours',
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Discount on a single dish: type/value chosen by the staff, amount recomputed on every recalculation
  for (const [col, def] of [['discount_type', "ENUM('percent','fixed') NULL"], ['discount_value', 'DECIMAL(8,2) NULL'], ['discount_amount', 'DECIMAL(10,2) NOT NULL DEFAULT 0'], ['discount_label', 'VARCHAR(100) NULL']]) {
    if (!(await columnExists(conn, 'order_items', col))) { await conn.execute(`ALTER TABLE order_items ADD COLUMN ${col} ${def}`); console.log(`  ↑ order_items.${col} added`); }
  }
  if (!(await columnExists(conn, 'orders', 'line_discount_total'))) { await conn.execute('ALTER TABLE orders ADD COLUMN line_discount_total DECIMAL(10,2) NOT NULL DEFAULT 0'); console.log('  ↑ orders.line_discount_total added'); }
  // Tares (packages of items sold by weight): the weight of the package and its price; the order gets a minus line for it.
  // branches.tare_mode says how the minus line is worked out: 'price' = the price in the tares table, 'weight' = the package weight x the item's price per kg.
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_suppliers (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, name VARCHAR(80) NOT NULL, phone VARCHAR(30) NULL, email VARCHAR(120) NULL, contact VARCHAR(80) NULL,
    pay_terms VARCHAR(40) NULL, delivery_days VARCHAR(40) NULL, notes VARCHAR(255) NULL, is_active BOOLEAN NOT NULL DEFAULT 1,
    UNIQUE KEY uq_inv_sup (branch_id, name), FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_items (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, name VARCHAR(80) NOT NULL, unit VARCHAR(10) NOT NULL DEFAULT 'unit', category VARCHAR(40) NULL, supplier_id INT NULL,
    min_qty DECIMAL(12,3) NOT NULL DEFAULT 0, last_cost DECIMAL(10,2) NOT NULL DEFAULT 0, vat_exempt BOOLEAN NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT 1,
    UNIQUE KEY uq_inv_item (branch_id, name), FOREIGN KEY (branch_id) REFERENCES branches(id), FOREIGN KEY (supplier_id) REFERENCES inv_suppliers(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_moves (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, item_id INT NOT NULL, kind VARCHAR(10) NOT NULL, qty DECIMAL(12,3) NOT NULL, unit_cost DECIMAL(10,2) NOT NULL DEFAULT 0,
    expiry DATE NULL, note VARCHAR(255) NULL, employee_id INT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY ix_inv_moves_item (item_id), FOREIGN KEY (item_id) REFERENCES inv_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_pos (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, supplier_id INT NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'draft', expected DATE NULL, note VARCHAR(255) NULL,
    created_by INT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, sent_at DATETIME NULL, KEY ix_inv_pos_branch (branch_id, status), FOREIGN KEY (supplier_id) REFERENCES inv_suppliers(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_po_lines (
    id INT AUTO_INCREMENT PRIMARY KEY, po_id INT NOT NULL, item_id INT NOT NULL, qty DECIMAL(12,3) NOT NULL, unit_cost DECIMAL(10,2) NOT NULL DEFAULT 0, received DECIMAL(12,3) NOT NULL DEFAULT 0,
    FOREIGN KEY (po_id) REFERENCES inv_pos(id) ON DELETE CASCADE, FOREIGN KEY (item_id) REFERENCES inv_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_receipts (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, po_id INT NULL, supplier_id INT NOT NULL, doc_no VARCHAR(40) NULL, total DECIMAL(12,2) NOT NULL DEFAULT 0, note VARCHAR(255) NULL,
    employee_id INT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (supplier_id) REFERENCES inv_suppliers(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // recipes (bill of materials): one per menu dish, or one per made-in-house item (sauce, dough) that other recipes can use
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_recipes (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, menu_item_id INT NULL, prep_item_id INT NULL, yield_qty DECIMAL(12,3) NOT NULL DEFAULT 1, note VARCHAR(255) NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_rec_menu (menu_item_id), UNIQUE KEY uq_rec_prep (prep_item_id), KEY ix_rec_branch (branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_recipe_lines (
    id INT AUTO_INCREMENT PRIMARY KEY, recipe_id INT NOT NULL, item_id INT NOT NULL, qty DECIMAL(12,4) NOT NULL, waste_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    KEY ix_rl_recipe (recipe_id), FOREIGN KEY (recipe_id) REFERENCES inv_recipes(id) ON DELETE CASCADE, FOREIGN KEY (item_id) REFERENCES inv_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // what was sold: one row per paid order line, with net revenue and the recipe cost at that moment (cost NULL = dish has no recipe)
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_sales (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, order_id INT NULL, order_item_id INT NULL, menu_item_id INT NOT NULL, name VARCHAR(200) NOT NULL, qty DECIMAL(10,3) NOT NULL,
    revenue DECIMAL(12,2) NOT NULL DEFAULT 0, cost DECIMAL(12,2) NULL, sold_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_sale_line (order_item_id), KEY ix_sales_day (branch_id, sold_at), KEY ix_sales_dish (menu_item_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await conn.execute(`CREATE TABLE IF NOT EXISTS inv_credits (
    id INT AUTO_INCREMENT PRIMARY KEY, branch_id INT NOT NULL, supplier_id INT NOT NULL, receipt_id INT NULL, item_id INT NOT NULL, qty DECIMAL(12,3) NOT NULL DEFAULT 0, amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    reason VARCHAR(10) NOT NULL, status VARCHAR(8) NOT NULL DEFAULT 'open', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, KEY ix_inv_credits (branch_id, status),
    FOREIGN KEY (supplier_id) REFERENCES inv_suppliers(id), FOREIGN KEY (item_id) REFERENCES inv_items(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'inv_moves', 'receipt_id'))) { await conn.execute('ALTER TABLE inv_moves ADD COLUMN receipt_id INT NULL'); console.log('  ↑ inv_moves.receipt_id'); }
  await conn.execute(`CREATE TABLE IF NOT EXISTS tares (
    id         INT AUTO_INCREMENT PRIMARY KEY,
    branch_id  INT NOT NULL,
    name       VARCHAR(60) NOT NULL,
    tare_kg    DECIMAL(7,3) NOT NULL DEFAULT 0,
    price      DECIMAL(8,2) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    is_active  BOOLEAN NOT NULL DEFAULT 1,
    UNIQUE KEY uq_tares_name (branch_id, name),
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'branches', 'tare_mode'))) { await conn.execute("ALTER TABLE branches ADD COLUMN tare_mode ENUM('price','weight') NOT NULL DEFAULT 'weight'"); console.log('  ↑ branches.tare_mode added (how the tare deduction is calculated)'); }
  if (!(await columnExists(conn, 'employees', 'group_id'))) { await conn.execute('ALTER TABLE employees ADD COLUMN group_id INT NULL'); console.log('  ↑ employees.group_id added'); }
  if (!(await columnExists(conn, 'shifts', 'legacy_id'))) { await conn.execute('ALTER TABLE shifts ADD COLUMN legacy_id INT NULL, ADD UNIQUE KEY uq_shift_legacy (branch_id, legacy_id)'); console.log('  ↑ shifts.legacy_id added'); }
  if (!(await columnExists(conn, 'employees', 'id_number'))) {
    await conn.execute('ALTER TABLE employees ADD COLUMN id_number VARCHAR(15) NULL, ADD COLUMN daily_norm_hours DECIMAL(4,2) NULL');
    console.log('  ↑ employees.id_number / daily_norm_hours added');
  }
  // every employee that already has an hourly rate: it becomes the first entry of his rate history
  await conn.execute("INSERT IGNORE INTO employee_rates (employee_id, effective_from, hourly_rate) SELECT id, COALESCE(hire_date, '2000-01-01'), hourly_rate FROM employees WHERE hourly_rate IS NOT NULL AND hourly_rate > 0");
  if (!(await columnExists(conn, 'branches', 'quick_notes'))) await conn.execute('ALTER TABLE branches ADD COLUMN quick_notes TEXT NULL');     // JSON list of the quick remark phrases of the POS (NULL = the built-in ones)
  if (!(await columnExists(conn, 'menu_items', 'allow_tare'))) { await conn.execute('ALTER TABLE menu_items ADD COLUMN allow_tare BOOLEAN NOT NULL DEFAULT 1'); console.log('  ↑ menu_items.allow_tare added'); }
  if (!(await columnExists(conn, 'branches', 'courses_enabled'))) { await conn.execute('ALTER TABLE branches ADD COLUMN courses_enabled BOOLEAN NOT NULL DEFAULT 0'); console.log('  ↑ branches.courses_enabled added (table meals served in courses: hold / fire)'); }
  if (!(await columnExists(conn, 'menu_items', 'course'))) { await conn.execute('ALTER TABLE menu_items ADD COLUMN course VARCHAR(20) NULL'); console.log('  ↑ menu_items.course added (NULL = prints at once)'); }
  if (!(await columnExists(conn, 'order_items', 'course'))) { await conn.execute('ALTER TABLE order_items ADD COLUMN course VARCHAR(20) NULL'); await conn.execute('ALTER TABLE order_items ADD COLUMN held BOOLEAN NOT NULL DEFAULT 0'); await conn.execute('ALTER TABLE order_items ADD COLUMN fired_at DATETIME NULL'); console.log('  ↑ order_items.course / held / fired_at added'); }
  if (!(await columnExists(conn, 'kitchen_tickets', 'course'))) { await conn.execute('ALTER TABLE kitchen_tickets ADD COLUMN course VARCHAR(20) NULL'); await conn.execute('ALTER TABLE kitchen_tickets ADD COLUMN fired BOOLEAN NOT NULL DEFAULT 0'); console.log('  ↑ kitchen_tickets.course / fired added'); }
  if (!(await columnExists(conn, 'branches', 'tares_enabled'))) {
    await conn.execute('ALTER TABLE branches ADD COLUMN tares_enabled BOOLEAN NOT NULL DEFAULT 0');
    await conn.execute('UPDATE branches b SET tares_enabled = 1 WHERE EXISTS (SELECT 1 FROM tares t WHERE t.branch_id = b.id)');          // already working with packages: stays on
    console.log('  ↑ branches.tares_enabled added (off unless the branch already had packages)');
  }
  if (!(await columnExists(conn, 'order_items', 'tare_of'))) { await conn.execute('ALTER TABLE order_items ADD COLUMN tare_of INT NULL, ADD INDEX idx_order_items_tare_of (tare_of)'); console.log('  ↑ order_items.tare_of added (the minus line of a package belongs to its weighed item)'); }
  // Tips: the tip is not part of the sales total; it is stored per payment (so cash tips and card tips can be told apart) and summed on the order
  if (!(await columnExists(conn, 'payments', 'tip'))) { await conn.execute('ALTER TABLE payments ADD COLUMN tip DECIMAL(10,2) NOT NULL DEFAULT 0'); console.log('  ↑ payments.tip added'); }
  // Daily report by email: who gets it and when (recipients are employees that have an email address)
  await conn.execute(`CREATE TABLE IF NOT EXISTS report_mail (
    branch_id    INT PRIMARY KEY,
    is_on        TINYINT(1) NOT NULL DEFAULT 0,
    send_time    VARCHAR(5) NOT NULL DEFAULT '23:30',
    employee_ids VARCHAR(500) NOT NULL DEFAULT '',
    last_sent    DATE NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  if (!(await columnExists(conn, 'orders', 'tip_total'))) { await conn.execute('ALTER TABLE orders ADD COLUMN tip_total DECIMAL(10,2) NOT NULL DEFAULT 0'); console.log('  ↑ orders.tip_total added'); }
  // Pictures and outline icons for menu groups / items (picture = existing image_url; icon = built-in outline icon key)
  for (const table of ['menu_groups', 'menu_items']) {
    for (const [col, def] of [['icon', 'VARCHAR(40) NULL']]) {
      if (!(await columnExists(conn, table, col))) {
        await conn.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
        console.log(`  ↑ ${table}.${col} added`);
      }
    }
  }
  // What the kitchen was last told about each line (add-ons snapshot), and whether the line changed since
  for (const [col, def] of [['kitchen_choices', 'TEXT NULL'], ['kitchen_dirty', 'BOOLEAN NOT NULL DEFAULT 0'], ['kitchen_qty', 'INT NULL']]) {
    if (!(await columnExists(conn, 'order_items', col))) {
      await conn.execute(`ALTER TABLE order_items ADD COLUMN ${col} ${def}`);
      console.log(`  ↑ order_items.${col} added`);
    }
  }
  for (const [col, def] of [['image_url', 'VARCHAR(255) NULL'], ['icon', 'VARCHAR(40) NULL']]) {
    if (!(await columnExists(conn, 'choice_options', col))) { await conn.execute(`ALTER TABLE choice_options ADD COLUMN ${col} ${def}`); console.log(`  ↑ choice_options.${col} added`); }
  }
  // An item saved in the new Back Office is no longer overwritten by the (automatic) sync from the old database
  if (!(await columnExists(conn, 'menu_items', 'legacy_locked'))) { await conn.execute('ALTER TABLE menu_items ADD COLUMN legacy_locked BOOLEAN NOT NULL DEFAULT 0'); console.log('  ↑ menu_items.legacy_locked added (items edited in the new system keep their values)'); }
  if (!(await columnExists(conn, 'menu_items', 'image_pop'))) {      // picture with transparent background that "pops out" of the POS button
    await conn.execute('ALTER TABLE menu_items ADD COLUMN image_pop BOOLEAN NOT NULL DEFAULT 0');
    console.log('  ↑ menu_items.image_pop added');
  }
  if (!(await columnExists(conn, 'legacy_connection', 'images_dir'))) {
    await conn.execute('ALTER TABLE legacy_connection ADD COLUMN images_dir VARCHAR(500) NULL');
    console.log('  ↑ legacy_connection.images_dir added');
  }
  if (!(await columnExists(conn, 'kitchen_tickets', 'old_quantity'))) {
    await conn.execute('ALTER TABLE kitchen_tickets ADD COLUMN old_quantity INT NULL AFTER quantity');
    console.log('  ↑ kitchen_tickets.old_quantity added');
  }
  // Menu names in Arabic and Russian (name_primary = local language, name_secondary = English)
  for (const table of ['menu_groups', 'menu_items', 'menu_choices']) {
    for (const col of ['name_ar', 'name_ru']) {
      if (!(await columnExists(conn, table, col))) {
        await conn.execute(`ALTER TABLE ${table} ADD COLUMN ${col} VARCHAR(200) NULL`);
        console.log(`  ↑ ${table}.${col} added`);
      }
    }
  }
  // Old flat per-item add-ons (menu_choices) become one option group per item, keeping the same ids for existing orders
  const [flat]: any = await conn.execute(
    `SELECT DISTINCT mc.item_id, mg.branch_id FROM menu_choices mc JOIN menu_items mi ON mi.id = mc.item_id JOIN menu_groups mg ON mg.id = mi.group_id
      WHERE mc.item_id NOT IN (SELECT item_id FROM item_choice_groups)`);
  for (const f of flat) {
    const [g]: any = await conn.execute('INSERT INTO choice_groups (branch_id, name_primary, name_secondary, name_ar, name_ru) VALUES (?, ?, ?, ?, ?)',
      [f.branch_id, 'תוספות', 'Extras', 'إضافات', 'Добавки']);
    await conn.execute(
      `INSERT IGNORE INTO choice_options (id, group_id, name_primary, name_secondary, name_ar, name_ru, extra_price, sort_order, is_active)
       SELECT id, ?, name_primary, name_secondary, name_ar, name_ru, extra_price, sort_order, is_active FROM menu_choices WHERE item_id = ?`, [g.insertId, f.item_id]);
    await conn.execute('INSERT INTO item_choice_groups (item_id, group_id) VALUES (?, ?)', [f.item_id, g.insertId]);
    console.log(`  ↑ add-ons of item ${f.item_id} moved to option groups`);
  }
  // Fill the demo menu (only where still empty, so real translations are never overwritten)
  for (const [code, [ar, ru]] of Object.entries(DEMO_ITEMS))
    await conn.execute('UPDATE menu_items SET name_ar = COALESCE(name_ar, ?), name_ru = COALESCE(name_ru, ?) WHERE code = ?', [ar, ru, code]);
  for (const [en, [ar, ru]] of Object.entries(DEMO_GROUPS))
    await conn.execute('UPDATE menu_groups SET name_ar = COALESCE(name_ar, ?), name_ru = COALESCE(name_ru, ?) WHERE name_secondary = ?', [ar, ru, en]);
  if (!(await columnExists(conn, 'branches', 'require_device_approval'))) {
    await conn.execute('ALTER TABLE branches ADD COLUMN require_device_approval BOOLEAN NOT NULL DEFAULT FALSE');
    console.log('  ↑ branches.require_device_approval added');
  }
  if (!(await columnExists(conn, 'employees', 'last_login_at'))) {
    await conn.execute('ALTER TABLE employees ADD COLUMN last_login_at DATETIME NULL');
    console.log('  ↑ employees.last_login_at added');
  }
  if (!(await columnExists(conn, 'order_items', 'voided_at'))) {
    await conn.execute('ALTER TABLE order_items ADD COLUMN voided_at DATETIME NULL AFTER void_by');
    console.log('  ↑ order_items.voided_at added');
  }
  // Each paid order and voided item is "claimed" by the Z report that covers it.
  // A period is everything not yet claimed, so no sale can be missed or counted twice.
  for (const table of ['orders', 'order_items']) {
    if (!(await columnExists(conn, table, 'z_report_id'))) {
      await conn.execute(
        `ALTER TABLE ${table}
           ADD COLUMN z_report_id INT NULL,
           ADD INDEX idx_${table}_z_report (z_report_id),
           ADD CONSTRAINT fk_${table}_z_report FOREIGN KEY (z_report_id) REFERENCES z_reports(id)`
      );
      console.log(`  ↑ ${table}.z_report_id added`);
    }
  }
  // The old per-denomination table was never used by any code; drop it only if it is empty.
  const [t]: any = await conn.execute(
    `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cash_declarations'`
  );
  if (t.length) {
    const [[c]]: any = await conn.execute('SELECT COUNT(*) AS n FROM cash_declarations');
    if (Number(c.n) === 0) {
      await conn.execute('DROP TABLE cash_declarations');
      console.log('  ↑ unused empty table cash_declarations removed');
    }
  }
}

async function migrate() {
  console.log('🚀 Starting migration...');
  const conn = await pool.getConnection();
  try {
    for (const sql of migrations) {
      const tableName = sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1];
      await conn.execute(sql);
      console.log(`  ✓ ${tableName}`);
    }
    await upgrades(conn);
    console.log('✅ Migration complete!');
  } catch (err) {
    console.error('❌ Migration failed:', err);
    throw err;
  } finally {
    conn.release();
    await pool.end();
  }
}

migrate().catch(() => process.exit(1));
