#!/bin/sh
set -e

python manage.py migrate --noinput
python manage.py seed_reporting --sync || python manage.py seed_reporting

exec gunicorn reporting_project.wsgi:application \
  --bind 0.0.0.0:8000 \
  --workers 2 \
  --threads 4 \
  --timeout 60 \
  --access-logfile - \
  --error-logfile -
