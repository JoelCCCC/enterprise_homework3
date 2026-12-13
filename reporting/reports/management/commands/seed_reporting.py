from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from reports.services.reporting import sync_orders_from_ecommerce


class Command(BaseCommand):
    help = "Idempotently seed the default reporting admin user and optionally pull initial orders."

    def add_arguments(self, parser):
        parser.add_argument(
            "--sync",
            action="store_true",
            help="Attempt an initial order pull from the E-Commerce API after seeding.",
        )

    def handle(self, *args, **options):
        User = get_user_model()
        username = settings.REPORTING_ADMIN_USERNAME
        email = settings.REPORTING_ADMIN_EMAIL
        password = settings.REPORTING_ADMIN_PASSWORD

        user, created = User.objects.get_or_create(
            username=username,
            defaults={"email": email, "is_staff": True, "is_superuser": True},
        )
        if created:
            user.set_password(password)
            user.save()
            self.stdout.write(self.style.SUCCESS(f"Created reporting admin user '{username}' ({email})."))
        else:
            self.stdout.write(f"Reporting admin user '{username}' already exists.")

        if options.get("sync"):
            res = sync_orders_from_ecommerce(triggered_by="startup_seed")
            if res["upstream_ok"]:
                self.stdout.write(self.style.SUCCESS(f"Pulled {res['pulled']} order(s) from E-Commerce API."))
            else:
                self.stdout.write(self.style.WARNING(f"Initial order pull skipped (upstream unavailable): {res['error']}"))
