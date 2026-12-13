from django.conf import settings


def service_links(request):
    return {
        "STOREFRONT_PUBLIC_URL": settings.STOREFRONT_PUBLIC_URL,
        "INVENTORY_PUBLIC_URL": settings.INVENTORY_PUBLIC_URL,
    }
