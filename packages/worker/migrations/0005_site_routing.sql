ALTER TABLE site_channels ADD COLUMN fqdn TEXT;
ALTER TABLE site_channels ADD COLUMN route_state TEXT NOT NULL DEFAULT 'active'
 CHECK(route_state IN ('active','inactive'));

CREATE UNIQUE INDEX site_channels_fqdn ON site_channels(fqdn) WHERE fqdn IS NOT NULL;
