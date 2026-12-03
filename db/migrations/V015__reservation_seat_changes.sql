INSERT INTO reservation_statuses (name)
VALUES ('moved')
ON CONFLICT (name) DO NOTHING;