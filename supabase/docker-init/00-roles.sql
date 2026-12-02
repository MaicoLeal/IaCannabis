-- Ensure local Supabase internal roles have the local demo password
ALTER USER supabase_auth_admin WITH PASSWORD 'postgres_local_demo_only';
ALTER USER authenticator WITH PASSWORD 'postgres_local_demo_only';
ALTER USER supabase_admin WITH PASSWORD 'postgres_local_demo_only';
