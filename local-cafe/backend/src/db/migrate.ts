import { pool } from "./index.js";

export async function runMigrations() {
  const client = await pool.connect();
  try {
    console.log("[Migration] Running idempotent schema migration for local PostgreSQL 16...");

    await client.query(`
      -- 1. Multi-Tenant infrastructure (Preserved for single-tenant local parity)
      CREATE TABLE IF NOT EXISTS cafes (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
      );

      -- Single-cafe local deployments use cafe_id = 1 throughout the schema.
      -- Seed that parent row before creating or seeding any dependent records.
      INSERT INTO cafes (id, name, slug)
      VALUES (1, 'Kusum Kunja Café', 'kusum-kunja')
      ON CONFLICT (id) DO NOTHING;

      -- Keep the SERIAL sequence ahead of the explicitly seeded ID without moving it backwards.
      SELECT setval(
        pg_get_serial_sequence('cafes', 'id'),
        GREATEST(
          COALESCE((SELECT MAX(id) FROM cafes), 1),
          COALESCE(pg_sequence_last_value(pg_get_serial_sequence('cafes', 'id')), 1)
        ),
        TRUE
      );

      CREATE TABLE IF NOT EXISTS restaurant_tables (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL REFERENCES cafes(id) ON DELETE CASCADE,
        table_number INTEGER NOT NULL,
        active_order_id BIGINT,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_restaurant_tables_cafe_id ON restaurant_tables(cafe_id);

      -- 2. Catalog & Restaurant Settings
      CREATE TABLE IF NOT EXISTS categories (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      ALTER TABLE categories ADD COLUMN IF NOT EXISTS walkin_only BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS menu_items (
        id SERIAL PRIMARY KEY,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        description TEXT,
        price NUMERIC(10, 2) NOT NULL,
        image_url TEXT,
        available BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_veg BOOLEAN NOT NULL DEFAULT TRUE,
        is_bestseller BOOLEAN NOT NULL DEFAULT FALSE,
        is_spicy BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sizes JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS walkin_only BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE INDEX IF NOT EXISTS idx_menu_items_category_id ON menu_items(category_id);
      CREATE INDEX IF NOT EXISTS idx_menu_items_available ON menu_items(available);

      CREATE TABLE IF NOT EXISTS menu_item_reviews (
        id BIGSERIAL PRIMARY KEY,
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
        reviewer_key_hash TEXT NOT NULL,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        review_text TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (menu_item_id, reviewer_key_hash)
      );

      CREATE INDEX IF NOT EXISTS idx_menu_item_reviews_recent
        ON menu_item_reviews(menu_item_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS restaurant_settings (
        id SERIAL PRIMARY KEY,
        restaurant_name TEXT NOT NULL DEFAULT 'Kusum Kunja Café',
        address TEXT,
        gstin TEXT,
        whatsapp_number TEXT,
        opening_hours TEXT,
        logo_url TEXT,
        banner_url TEXT,
        primary_color TEXT NOT NULL DEFAULT '#c9a96e',
        tagline TEXT
      );

      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS gstin TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS phone_number TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS discover_category_id INTEGER;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS discover_button_label TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS instagram_url TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS facebook_url TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS google_review_url TEXT;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS social_links JSONB NOT NULL DEFAULT '[]'::jsonb;

      -- Update only the previous default brand; preserve custom café names.
      UPDATE restaurant_settings
      SET restaurant_name = 'Kusum Kunja Café'
      WHERE lower(trim(restaurant_name)) IN ('the golden brew', 'the golden brew cafe', 'the golden brew café');

      UPDATE cafes
      SET name = 'Kusum Kunja Café'
      WHERE lower(trim(name)) IN ('the golden brew', 'the golden brew cafe', 'the golden brew café');

      -- 3. Orders & Normalized Order Items
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE RESTRICT,
        table_id INTEGER REFERENCES restaurant_tables(id) ON DELETE SET NULL,
        table_number TEXT,
        customer_name TEXT,
        customer_phone TEXT,
        subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        tax NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        total NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        status TEXT NOT NULL DEFAULT 'pending',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        is_paid BOOLEAN NOT NULL DEFAULT FALSE,
        updated BOOLEAN NOT NULL DEFAULT FALSE,
        is_updated BOOLEAN NOT NULL DEFAULT FALSE,
        latest_added_items JSONB,
        whatsapp_sent BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT,
        order_access_token_hash TEXT,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
      CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_is_active ON orders(is_active);
      CREATE INDEX IF NOT EXISTS idx_orders_table_id ON orders(table_id);

      CREATE TABLE IF NOT EXISTS order_items (
        id SERIAL PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
        item_name TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
      CREATE INDEX IF NOT EXISTS idx_order_items_menu_item_id ON order_items(menu_item_id);
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS is_served BOOLEAN NOT NULL DEFAULT FALSE;

      -- 4. Loyalty Program & Admin Authentication
      CREATE TABLE IF NOT EXISTS rewards_users (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT UNIQUE,
        email TEXT UNIQUE,
        pin_hash TEXT,
        stars INTEGER NOT NULL DEFAULT 0,
        total_visits INTEGER NOT NULL DEFAULT 0,
        reward_available BOOLEAN NOT NULL DEFAULT FALSE,
        rewards_claimed INTEGER NOT NULL DEFAULT 0,
        last_star_date DATE,
        last_visit_date DATE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_rewards_users_phone ON rewards_users(phone);
      CREATE INDEX IF NOT EXISTS idx_rewards_users_email ON rewards_users(email);

      CREATE TABLE IF NOT EXISTS admin_roles (
        id SERIAL PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        description TEXT,
        permissions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name TEXT,
        role_id INTEGER REFERENCES admin_roles(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS full_name TEXT;
      ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES admin_roles(id) ON DELETE SET NULL;
      ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

      -- 5. Shared Table Sessions for QR Ordering
      CREATE TABLE IF NOT EXISTS table_sessions (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 4),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        finished_at TIMESTAMP WITH TIME ZONE
      );

      CREATE INDEX IF NOT EXISTS idx_table_sessions_table_status ON table_sessions(table_number, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_session_per_table ON table_sessions(table_number) WHERE (status = 'active');

      CREATE TABLE IF NOT EXISTS table_session_members (
        id SERIAL PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
        guest_token_hash TEXT NOT NULL UNIQUE,
        guest_name TEXT,
        is_first_guest BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_session_members_session_id ON table_session_members(session_id);

      -- Add session_id and guest_member_id to orders table (idempotent)
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS session_id INTEGER REFERENCES table_sessions(id) ON DELETE SET NULL;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS guest_member_id INTEGER REFERENCES table_session_members(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_orders_session_id ON orders(session_id);
      CREATE INDEX IF NOT EXISTS idx_orders_guest_member_id ON orders(guest_member_id);

      -- Add idempotency_key and idempotency_payload_hash to orders table (idempotent, partial unique index)
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_payload_hash TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key ON orders(idempotency_key) WHERE idempotency_key IS NOT NULL;

      -- Add is_paid, payment_method, and manual_discount to table_sessions (idempotent)
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS payment_method TEXT;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS upi_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS cash_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS manual_discount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS join_code TEXT;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS created_by TEXT;
      ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS cart_items JSONB NOT NULL DEFAULT '[]'::jsonb;
      CREATE INDEX IF NOT EXISTS idx_table_sessions_is_paid ON table_sessions(is_paid);

      -- Relax party_size constraint up to 20 guests so partners can pair dynamically without pre-selecting party size (idempotent)
      ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_party_size_check;
      ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_party_size_check CHECK (party_size BETWEEN 1 AND 20);

      -- Update table_sessions status check to permit 'closed' alongside 'active' and 'finished' (idempotent)
      ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_status_check;
      ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_status_check CHECK (status IN ('active', 'finished', 'closed'));

      -- 6. Offers & Combos Management
      CREATE TABLE IF NOT EXISTS offers (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        code TEXT,
        badge TEXT,
        offer_type TEXT NOT NULL DEFAULT 'discount' CHECK (offer_type IN ('discount', 'combo')),
        discount_type TEXT NOT NULL DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'flat')),
        discount_value NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        min_order_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        combo_price NUMERIC(10, 2),
        combo_items JSONB DEFAULT '[]'::jsonb,
        image_url TEXT,
        start_date DATE,
        end_date DATE,
        start_time TIME,
        end_time TIME,
        days_of_week JSONB DEFAULT '[]'::jsonb,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_offers_code ON offers(UPPER(code));
      CREATE INDEX IF NOT EXISTS idx_offers_is_active ON offers(is_active);
      CREATE INDEX IF NOT EXISTS idx_offers_cafe_id ON offers(cafe_id);

      ALTER TABLE offers ADD COLUMN IF NOT EXISTS coupon_only BOOLEAN NOT NULL DEFAULT FALSE;

      -- Add discount, promo_code, and offer_id to orders table (idempotent)
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS promo_code TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_orders_offer_id ON orders(offer_id);

      -- Seed imported / demo promotional content as inactive admin drafts if not already present.
      -- Note: Unapproved demo or mismatched promotions are never published as active offers.
      -- They remain inactive drafts (is_active = FALSE) until an administrator explicitly reviews and activates them.
      -- Existing admin-created or customized offers are preserved and never overwritten.
      INSERT INTO offers (
        cafe_id, title, description, code, badge, offer_type,
        discount_type, discount_value, min_order_amount,
        start_time, end_time, is_active, sort_order
      )
      SELECT 1, '20% OFF Breakfast Combo (Draft)',
             'Order any handcrafted specialty coffee with a croissant or avocado toast before 11:30 AM.',
             'BREAKFAST20', 'Daily until 11:30 AM', 'discount',
             'percentage', 20.00, 0.00,
             NULL, '11:30:00', FALSE, 1
      WHERE NOT EXISTS (SELECT 1 FROM offers WHERE UPPER(code) = 'BREAKFAST20');

      INSERT INTO offers (
        cafe_id, title, description, code, badge, offer_type,
        discount_type, discount_value, min_order_amount,
        start_time, end_time, is_active, sort_order
      )
      SELECT 1, 'Buy 2 Coffees, Get 1 Pastry (Draft)',
             'Order any 2 signature espresso or cold brew drinks and receive a complimentary artisan pastry at Kusum Kunja Café.',
             'GOLDENBREW', 'All-Day Special', 'discount',
             'flat', 50.00, 150.00,
             NULL, NULL, FALSE, 2
      WHERE NOT EXISTS (SELECT 1 FROM offers WHERE UPPER(code) = 'GOLDENBREW');

      INSERT INTO offers (
        cafe_id, title, description, code, badge, offer_type,
        discount_type, discount_value, min_order_amount,
        start_time, end_time, is_active, sort_order
      )
      SELECT 1, 'Flat ₹75 OFF on QR Orders (Draft)',
             'Enjoy ₹75 instant savings on orders above ₹300 placed directly from your table.',
             'FLAT75', 'Min Order ₹300', 'discount',
             'flat', 75.00, 300.00,
             NULL, NULL, FALSE, 3
      WHERE NOT EXISTS (SELECT 1 FROM offers WHERE UPPER(code) = 'FLAT75');

      INSERT INTO offers (
        cafe_id, title, description, code, badge, offer_type,
        discount_type, discount_value, min_order_amount,
        start_time, end_time, is_active, sort_order
      )
      SELECT 1, '15% OFF Desserts & Coolers (Draft)',
             'Relax during afternoon hours with 15% discount on all cakes, tarts, and botanical coolers.',
             'HAPPYHOUR', '4:00 PM – 7:00 PM', 'discount',
             'percentage', 15.00, 0.00,
             '16:00:00', '19:00:00', FALSE, 4
      WHERE NOT EXISTS (SELECT 1 FROM offers WHERE UPPER(code) = 'HAPPYHOUR');

      INSERT INTO offers (
        cafe_id, title, description, code, badge, offer_type,
        discount_type, discount_value, min_order_amount,
        combo_price, combo_items, is_active, sort_order
      )
      SELECT 1, 'Specialty Coffee & Croissant Combo (Draft)',
             'Pair any signature handcrafted espresso or cappuccino with a warm, flaky butter croissant at Kusum Kunja Café.',
             'COFFEECOMBO', 'Breakfast Combo', 'combo',
             'flat', 0.00, 0.00,
             189.00, '[{"name": "Cappuccino", "quantity": 1}, {"name": "Butter Croissant", "quantity": 1}]'::jsonb,
             FALSE, 5
      WHERE NOT EXISTS (SELECT 1 FROM offers WHERE UPPER(code) = 'COFFEECOMBO');

      -- Ensure previously seeded demo records are marked inactive drafts
      UPDATE offers
      SET is_active = FALSE
      WHERE code IN ('BREAKFAST20', 'GOLDENBREW', 'FLAT75', 'HAPPYHOUR', 'COFFEECOMBO')
        AND (title LIKE '%(Draft)%' OR description ILIKE '%croissant%' OR description ILIKE '%pastry%' OR description ILIKE '%Kusum%');

      -- 7. Menu Item Inventory & Stock Movements
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS track_inventory BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS inventory_quantity NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS inventory_unit TEXT NOT NULL DEFAULT 'portions';
      ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS low_stock_threshold NUMERIC(10, 2) NOT NULL DEFAULT 5.00;

      CREATE INDEX IF NOT EXISTS idx_menu_items_track_inventory ON menu_items(track_inventory);

      CREATE TABLE IF NOT EXISTS inventory_movements (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
        movement_type TEXT NOT NULL CHECK (movement_type IN ('stock_in', 'stock_out', 'order_deduction', 'order_reversal', 'opening_stock', 'adjustment')),
        quantity NUMERIC(10, 2) NOT NULL,
        balance_after NUMERIC(10, 2) NOT NULL,
        unit TEXT NOT NULL DEFAULT 'portions',
        reason TEXT,
        order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
        performed_by TEXT NOT NULL DEFAULT 'admin',
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_movements_item_id ON inventory_movements(menu_item_id);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_type ON inventory_movements(movement_type);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_created_at ON inventory_movements(created_at);
      CREATE INDEX IF NOT EXISTS idx_inventory_movements_order_id ON inventory_movements(order_id);

      -- Add inventory_deducted to orders table (idempotent)
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS inventory_deducted BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_orders_inventory_deducted ON orders(inventory_deducted);

      -- 8. Raw Materials, Supplies, and Recipe Consumption
      CREATE TABLE IF NOT EXISTS raw_materials (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Ingredients',
        sku TEXT,
        base_unit TEXT NOT NULL DEFAULT 'kg',
        current_stock NUMERIC(12, 3) NOT NULL DEFAULT 0.000,
        low_stock_threshold NUMERIC(12, 3) NOT NULL DEFAULT 2.000,
        supplier TEXT,
        unit_cost NUMERIC(10, 2),
        batch_number TEXT,
        expiry_date DATE,
        is_archived BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_raw_materials_cafe ON raw_materials(cafe_id);
      CREATE INDEX IF NOT EXISTS idx_raw_materials_category ON raw_materials(category);
      CREATE INDEX IF NOT EXISTS idx_raw_materials_is_archived ON raw_materials(is_archived);
      CREATE INDEX IF NOT EXISTS idx_raw_materials_expiry ON raw_materials(expiry_date);

      CREATE TABLE IF NOT EXISTS raw_material_movements (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id) ON DELETE RESTRICT,
        movement_type TEXT NOT NULL CHECK (movement_type IN ('stock_in', 'stock_out', 'adjustment', 'recipe_consumption', 'order_reversal', 'opening_stock')),
        quantity NUMERIC(12, 3) NOT NULL,
        unit TEXT NOT NULL DEFAULT 'kg',
        base_quantity NUMERIC(12, 3) NOT NULL,
        balance_before NUMERIC(12, 3) NOT NULL,
        balance_after NUMERIC(12, 3) NOT NULL,
        unit_cost NUMERIC(10, 2),
        total_cost NUMERIC(10, 2),
        supplier TEXT,
        invoice_ref TEXT,
        batch_number TEXT,
        expiry_date DATE,
        reason TEXT,
        order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
        performed_by TEXT NOT NULL DEFAULT 'admin',
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_rm_movements_item ON raw_material_movements(raw_material_id);
      CREATE INDEX IF NOT EXISTS idx_rm_movements_type ON raw_material_movements(movement_type);
      CREATE INDEX IF NOT EXISTS idx_rm_movements_created ON raw_material_movements(created_at);
      CREATE INDEX IF NOT EXISTS idx_rm_movements_order ON raw_material_movements(order_id);

      CREATE TABLE IF NOT EXISTS menu_item_recipes (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
        raw_material_id INTEGER NOT NULL REFERENCES raw_materials(id) ON DELETE RESTRICT,
        quantity NUMERIC(12, 3) NOT NULL,
        unit TEXT NOT NULL DEFAULT 'kg',
        notes TEXT,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        UNIQUE (menu_item_id, raw_material_id)
      );

      -- Migration: Ensure foreign keys on raw_material_movements and menu_item_recipes
      -- strictly enforce ON DELETE RESTRICT to preserve immutable audit logs and recipe history.
      DO $$
      BEGIN
        -- raw_material_movements -> raw_materials (RESTRICT)
        IF EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'raw_material_movements_raw_material_id_fkey'
        ) THEN
          ALTER TABLE raw_material_movements DROP CONSTRAINT raw_material_movements_raw_material_id_fkey;
        END IF;
        ALTER TABLE raw_material_movements
          ADD CONSTRAINT raw_material_movements_raw_material_id_fkey
          FOREIGN KEY (raw_material_id) REFERENCES raw_materials(id) ON DELETE RESTRICT;

        -- menu_item_recipes -> raw_materials (RESTRICT)
        IF EXISTS (
          SELECT 1 FROM information_schema.table_constraints
          WHERE constraint_name = 'menu_item_recipes_raw_material_id_fkey'
        ) THEN
          ALTER TABLE menu_item_recipes DROP CONSTRAINT menu_item_recipes_raw_material_id_fkey;
        END IF;
        ALTER TABLE menu_item_recipes
          ADD CONSTRAINT menu_item_recipes_raw_material_id_fkey
          FOREIGN KEY (raw_material_id) REFERENCES raw_materials(id) ON DELETE RESTRICT;
      EXCEPTION
        WHEN undefined_table THEN NULL;
      END $$;

      CREATE INDEX IF NOT EXISTS idx_recipes_menu_item ON menu_item_recipes(menu_item_id);
      CREATE INDEX IF NOT EXISTS idx_recipes_raw_material ON menu_item_recipes(raw_material_id);

      ALTER TABLE orders ADD COLUMN IF NOT EXISTS raw_materials_deducted BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_orders_raw_materials_deducted ON orders(raw_materials_deducted);

      -- 9. Table Scan Links (Reusable Printed QR & Single-Use Access Tokens)
      CREATE TABLE IF NOT EXISTS table_scan_links (
        id SERIAL PRIMARY KEY,
        cafe_id INTEGER NOT NULL DEFAULT 1 REFERENCES cafes(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        is_superseded BOOLEAN NOT NULL DEFAULT FALSE,
        redeemed_at TIMESTAMP WITH TIME ZONE,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_scan_links_token_hash ON table_scan_links(token_hash);
      CREATE INDEX IF NOT EXISTS idx_scan_links_table ON table_scan_links(table_number, is_superseded, redeemed_at);

      -- 10. USB Thermal Printer Integration (KOT, Invoices & Print Jobs)
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS variations JSONB;
      ALTER TABLE order_items ADD COLUMN IF NOT EXISTS special_instructions TEXT;

      CREATE SEQUENCE IF NOT EXISTS kot_number_seq START 1;
      CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1;

      CREATE TABLE IF NOT EXISTS kot_records (
        id SERIAL PRIMARY KEY,
        kot_number TEXT NOT NULL UNIQUE,
        session_id INTEGER REFERENCES table_sessions(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        order_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        items_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'PRINTED', 'FAILED')),
        is_reprint BOOLEAN NOT NULL DEFAULT FALSE,
        original_kot_id INTEGER REFERENCES kot_records(id) ON DELETE SET NULL,
        reprint_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      ALTER TABLE kot_records ALTER COLUMN session_id DROP NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_kot_records_session_id ON kot_records(session_id);
      CREATE INDEX IF NOT EXISTS idx_kot_records_created_at ON kot_records(created_at DESC);

      -- Enforce at the DB level that an order_item belongs to at most one original KOT
      CREATE TABLE IF NOT EXISTS kot_order_items (
        order_item_id INTEGER PRIMARY KEY REFERENCES order_items(id) ON DELETE CASCADE,
        kot_id INTEGER NOT NULL REFERENCES kot_records(id) ON DELETE CASCADE,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_kot_order_items_kot_id ON kot_order_items(kot_id);
      CREATE INDEX IF NOT EXISTS idx_kot_order_items_order_id ON kot_order_items(order_id);

      CREATE TABLE IF NOT EXISTS invoice_records (
        id SERIAL PRIMARY KEY,
        invoice_number TEXT NOT NULL UNIQUE,
        session_id INTEGER NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        bill_signature TEXT NOT NULL,
        items_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
        subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        tax_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        tax_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
        discount_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
        grand_total NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid')),
        payment_method TEXT,
        is_superseded BOOLEAN NOT NULL DEFAULT FALSE,
        reprint_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        UNIQUE (session_id, bill_signature)
      );

      ALTER TABLE invoice_records ADD COLUMN IF NOT EXISTS payment_method TEXT;

      CREATE INDEX IF NOT EXISTS idx_invoice_records_session_id ON invoice_records(session_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_active_per_session ON invoice_records(session_id) WHERE (is_superseded = FALSE);

      CREATE TABLE IF NOT EXISTS print_jobs (
        id SERIAL PRIMARY KEY,
        session_id INTEGER REFERENCES table_sessions(id) ON DELETE CASCADE,
        table_id INTEGER REFERENCES restaurant_tables(id) ON DELETE SET NULL,
        table_number TEXT,
        print_type TEXT NOT NULL CHECK (print_type IN ('KOT', 'INVOICE')),
        order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
        kot_id INTEGER REFERENCES kot_records(id) ON DELETE CASCADE,
        invoice_id INTEGER REFERENCES invoice_records(id) ON DELETE CASCADE,
        is_reprint BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'PRINTED', 'FAILED')),
        printer_name TEXT,
        idempotency_key TEXT UNIQUE,
        escpos_payload TEXT,
        preview_text TEXT,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        printed_at TIMESTAMP WITH TIME ZONE,
        error_message TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_print_jobs_session_id ON print_jobs(session_id);
      CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_print_jobs_created_at ON print_jobs(created_at DESC);

      -- 11. Outbound Windows Background Print Agents & Printer Management Settings
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS auto_print_kot BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS allow_customer_bill_print BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS selected_printer_name TEXT;

      CREATE TABLE IF NOT EXISTS print_agents (
        id SERIAL PRIMARY KEY,
        agent_id TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT 'Cafe Counter Windows PC',
        printer_name TEXT,
        printer_online BOOLEAN NOT NULL DEFAULT FALSE,
        printer_reason TEXT,
        available_printers JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('ONLINE', 'OFFLINE')),
        last_heartbeat_at TIMESTAMP WITH TIME ZONE,
        agent_version TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      ALTER TABLE kot_records DROP CONSTRAINT IF EXISTS kot_records_status_check;
      ALTER TABLE kot_records ADD CONSTRAINT kot_records_status_check
        CHECK (status IN ('PENDING', 'PROCESSING', 'PRINTED', 'FAILED', 'UNCERTAIN'));

      ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_print_type_check;
      ALTER TABLE print_jobs ADD CONSTRAINT print_jobs_print_type_check
        CHECK (print_type IN ('KOT', 'INVOICE', 'TEST', 'CALIBRATION'));

      ALTER TABLE print_jobs DROP CONSTRAINT IF EXISTS print_jobs_status_check;
      ALTER TABLE print_jobs ADD CONSTRAINT print_jobs_status_check
        CHECK (status IN ('PENDING', 'PROCESSING', 'PRINTED', 'FAILED', 'UNCERTAIN'));

      ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS claimed_by_agent_id TEXT;
      ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMP WITH TIME ZONE;
      ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS payload_json JSONB;
      ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS uncertain_reason TEXT;

      -- 12. 80mm Thermal Printer Calibration & Layout Profile
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_paper_width_mm INTEGER NOT NULL DEFAULT 80;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_printable_width_mm INTEGER NOT NULL DEFAULT 72;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_columns INTEGER NOT NULL DEFAULT 48;
      ALTER TABLE restaurant_settings ALTER COLUMN printer_columns SET DEFAULT 48;
      UPDATE restaurant_settings SET printer_columns = 48 WHERE printer_columns = 42;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_left_margin_dots INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_printable_width_dots INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_font TEXT NOT NULL DEFAULT 'A';
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_cut_enabled BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE restaurant_settings ADD COLUMN IF NOT EXISTS printer_horizontal_offset_mm NUMERIC(4, 1) NOT NULL DEFAULT -4.1;
      ALTER TABLE restaurant_settings ALTER COLUMN printer_horizontal_offset_mm SET DEFAULT -4.1;
      UPDATE restaurant_settings SET printer_horizontal_offset_mm = -4.1 WHERE printer_horizontal_offset_mm IN (0.0, -3.0, -3.1, -3.6);

      -- 13. Role-Based Access Control (RBAC) Seed
      INSERT INTO admin_roles (name, description, permissions, is_system)
      VALUES (
        'Owner',
        'Full unrestricted access to every admin panel, users, and backups',
        ARRAY['overview','menu','orders','offers','raw_materials','analytics','expenses','qr','printers','backups','settings','users'],
        TRUE
      )
      ON CONFLICT (name) DO UPDATE SET
        permissions = EXCLUDED.permissions,
        is_system = TRUE;

      -- Seed default staff role templates once when no non-system roles exist
      INSERT INTO admin_roles (name, description, permissions, is_system)
      SELECT v.name, v.description, v.permissions, FALSE
      FROM (
        VALUES
          ('Manager', 'Manage daily operations, menu, stock, analytics, expenses, and printers', ARRAY['overview','menu','orders','offers','raw_materials','analytics','expenses','qr','printers','settings']),
          ('Cashier', 'Take and settle orders, sessions, and print customer bills', ARRAY['overview','orders']),
          ('Kitchen Staff', 'Monitor incoming orders and track raw material inventory', ARRAY['orders','raw_materials'])
      ) AS v(name, description, permissions)
      WHERE (SELECT COUNT(*) FROM admin_roles WHERE is_system = FALSE) = 0
      ON CONFLICT (name) DO NOTHING;

      -- Ensure pre-existing admin accounts inherit the Owner role
      UPDATE admin_users
      SET role_id = (SELECT id FROM admin_roles WHERE name = 'Owner' LIMIT 1)
      WHERE role_id IS NULL;

      -- 14. Daily resetting order numbers (#1 each day in Asia/Kolkata)
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS daily_order_number INTEGER;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_time TEXT;
      CREATE INDEX IF NOT EXISTS idx_orders_daily_order_number ON orders(daily_order_number);

      CREATE TABLE IF NOT EXISTS daily_order_counters (
        order_date DATE PRIMARY KEY,
        last_number INTEGER NOT NULL DEFAULT 0
      );

      WITH numbered AS (
        SELECT
          id,
          ROW_NUMBER() OVER (
            PARTITION BY (created_at AT TIME ZONE 'Asia/Kolkata')::date
            ORDER BY created_at ASC, id ASC
          )::integer AS seq_num
        FROM orders
      )
      UPDATE orders o
      SET daily_order_number = numbered.seq_num
      FROM numbered
      WHERE o.id = numbered.id
        AND o.daily_order_number IS NULL;

      INSERT INTO daily_order_counters (order_date, last_number)
      SELECT
        (created_at AT TIME ZONE 'Asia/Kolkata')::date AS order_date,
        COALESCE(MAX(daily_order_number), 0)::integer AS last_number
      FROM orders
      GROUP BY 1
      ON CONFLICT (order_date) DO UPDATE
        SET last_number = GREATEST(daily_order_counters.last_number, EXCLUDED.last_number);

      -- 15. Performance indexes eliminating full-table & lateral scans on orders, sessions, KOTs & print jobs
      CREATE INDEX IF NOT EXISTS idx_print_jobs_order_type_id ON print_jobs(order_id, print_type, id DESC);
      CREATE INDEX IF NOT EXISTS idx_print_jobs_kot_type_id ON print_jobs(kot_id, print_type, id DESC);
      CREATE INDEX IF NOT EXISTS idx_print_jobs_session_type_id ON print_jobs(session_id, print_type, id DESC);
      CREATE INDEX IF NOT EXISTS idx_invoice_records_session_superseded_created ON invoice_records(session_id, created_at DESC) WHERE is_superseded = FALSE;
      CREATE INDEX IF NOT EXISTS idx_orders_session_status ON orders(session_id, status);
      CREATE INDEX IF NOT EXISTS idx_orders_created_id_desc ON orders(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_print_agents_active_heartbeat ON print_agents(is_active, last_heartbeat_at DESC);

      -- 16. Business Expense Management
      CREATE TABLE IF NOT EXISTS business_expenses (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Other',
        amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
        expense_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
        notes TEXT DEFAULT '',
        created_by TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_business_expenses_date ON business_expenses(expense_date DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_business_expenses_category ON business_expenses(category);

      -- 17. Admin Web Push VAPID keys & device subscriptions
      CREATE TABLE IF NOT EXISTS push_vapid_keys (
        id INTEGER PRIMARY KEY DEFAULT 1,
        public_key TEXT NOT NULL,
        private_key TEXT NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        admin_user_id INTEGER REFERENCES admin_users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_updated ON push_subscriptions(updated_at DESC);
    `);

    console.log("[Migration] Schema migration completed successfully with zero copied production rows.");
  } catch (err) {
    console.error("[Migration] Error running migration:", err);
    throw err;
  } finally {
    client.release();
  }
}

// Allow direct execution
if (process.argv[1]?.endsWith("migrate.ts") || process.argv[1]?.endsWith("migrate.js")) {
  runMigrations()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

