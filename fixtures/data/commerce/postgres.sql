-- Fictional commerce fixture. Run only against a disposable test database.
BEGIN;
CREATE SCHEMA IF NOT EXISTS commerce;
SET search_path TO commerce;
CREATE TABLE customers (
  customer_id bigint PRIMARY KEY,
  display_name text NOT NULL,
  email text NOT NULL UNIQUE,
  region text NOT NULL,
  joined_at timestamptz NOT NULL,
  preferences jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE products (
  product_id bigint PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL,
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  attributes jsonb NOT NULL,
  archived_at timestamptz
);
CREATE TABLE orders (
  order_id bigint PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES customers,
  status text NOT NULL CHECK (status IN ('pending','processing','shipped','delivered','cancelled')),
  ordered_at timestamptz NOT NULL,
  shipping_address jsonb NOT NULL,
  note text
);
CREATE TABLE order_items (
  order_id bigint NOT NULL REFERENCES orders,
  line_number integer NOT NULL,
  product_id bigint NOT NULL REFERENCES products,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL,
  PRIMARY KEY (order_id,line_number)
);
CREATE TABLE payments (
  payment_id bigint PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders,
  amount numeric(12,2) NOT NULL,
  status text NOT NULL,
  paid_at timestamptz,
  provider_reference text
);
CREATE TABLE inventory (
  product_id bigint NOT NULL REFERENCES products,
  warehouse text NOT NULL,
  available integer NOT NULL CHECK (available >= 0),
  reserved integer NOT NULL CHECK (reserved >= 0),
  PRIMARY KEY (product_id,warehouse)
);
INSERT INTO customers
SELECT n, format('Sample customer %s',lpad(n::text,3,'0')),format('customer-%s@example.invalid',n),
       (ARRAY['Europe','Asia','Americas'])[1+n%3],
       timestamptz '2026-09-01 09:00:00+00' + n*interval '1 day',
       jsonb_build_object('newsletter',n%2=0,'language',(ARRAY['en','tr','de'])[1+n%3])
FROM generate_series(1,24) n;
INSERT INTO products
SELECT n,format('DEMO-%s',lpad(n::text,4,'0')),
       (ARRAY['Canvas tote','Desk light','Field notebook','Travel mug','Cotton throw','Wireless mouse','Ceramic bowl','Trail bottle'])[1+(n-1)%8] || CASE WHEN n>8 THEN ' · ' || ((n-1)/8+1)::text ELSE '' END,
       (ARRAY['Accessories','Home','Stationery','Outdoors'])[1+(n-1)%4],
       (8.50+n*3.25)::numeric(12,2),
       jsonb_build_object('color',(ARRAY['Sage','Sand','Slate','Terracotta'])[1+n%4],'weightGrams',120+n*17,'tags',jsonb_build_array('demo','commerce')),
       CASE WHEN n=24 THEN timestamptz '2026-11-01 00:00:00+00' END
FROM generate_series(1,24) n;
INSERT INTO orders
SELECT 1000+n,1+(n-1)%24,(ARRAY['pending','processing','shipped','delivered','cancelled'])[1+n%5],
       timestamptz '2026-11-01 08:00:00+00'+n*interval '3 hours',
       jsonb_build_object('city',(ARRAY['Sample City A','Sample City B','Sample City C'])[1+n%3],'postalCode',format('DEMO-%s',n),'country','XX'),
       CASE WHEN n%7=0 THEN 'Fictional gift order — handle with care' WHEN n%11=0 THEN 'Unicode sample: İstanbul · 東京' END
FROM generate_series(1,120) n;
INSERT INTO order_items
SELECT o.order_id,line,p.product_id,1+(o.order_id+line)%3,p.unit_price
FROM orders o CROSS JOIN generate_series(1,3) line
JOIN products p ON p.product_id=1+(o.order_id+line)%24;
INSERT INTO payments
SELECT o.order_id+9000,o.order_id,sum(i.quantity*i.unit_price),
       CASE WHEN o.status='cancelled' THEN 'refunded' WHEN o.status='pending' THEN 'pending' ELSE 'captured' END,
       CASE WHEN o.status<>'pending' THEN o.ordered_at+interval '2 minutes' END,
       CASE WHEN o.status<>'pending' THEN format('fixture-payment-%s',o.order_id) END
FROM orders o JOIN order_items i USING(order_id) GROUP BY o.order_id;
INSERT INTO inventory
SELECT product_id,w,20+product_id*3,product_id%7
FROM products CROSS JOIN unnest(ARRAY['demo-north','demo-south']) w;
CREATE INDEX orders_customer_time_idx ON orders(customer_id,ordered_at DESC);
CREATE INDEX orders_status_time_idx ON orders(status,ordered_at DESC);
CREATE INDEX order_items_product_idx ON order_items(product_id);
CREATE INDEX products_attributes_idx ON products USING gin(attributes);
CREATE VIEW order_summary AS
SELECT o.order_id,c.display_name AS customer,o.status,o.ordered_at,
       count(*)::integer AS line_count,sum(i.quantity*i.unit_price)::numeric(12,2) AS total
FROM orders o JOIN customers c USING(customer_id) JOIN order_items i USING(order_id)
GROUP BY o.order_id,c.display_name;
COMMIT;
