from django.contrib import admin
from django.urls import include, path

admin.site.site_header = "Acme Reporting Administration"
admin.site.site_title = "Acme Reporting Admin"
admin.site.index_title = "Reporting Database & Snapshots"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", include("reports.urls")),
]
