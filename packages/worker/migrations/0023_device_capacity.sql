CREATE INDEX device_status_expiry ON account_auth_devices(status,expires_at);
CREATE INDEX auth_state_device ON account_auth_states(device_id);
CREATE INDEX auth_session_device ON account_auth_sessions(device_id);
