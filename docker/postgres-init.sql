CREATE DATABASE askmico_test;
ALTER DATABASE askmico SET timezone TO 'UTC';
ALTER DATABASE askmico_test SET timezone TO 'UTC';
\c askmico_test
CREATE EXTENSION IF NOT EXISTS postgis;
