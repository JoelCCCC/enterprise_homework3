from django.urls import path

from . import views

app_name = "reports"

urlpatterns = [
    # Health probes
    path("health/live", views.health_live, name="health_live"),
    path("health/ready", views.health_ready, name="health_ready"),
    # Auth
    path("login/", views.login_view, name="login"),
    path("logout/", views.logout_view, name="logout"),
    # Dashboard UI
    path("", views.dashboard_view, name="dashboard"),
    path("sales/", views.sales_report_view, name="sales"),
    path("orders/", views.orders_report_view, name="orders"),
    path("system/", views.system_report_view, name="system"),
    # JSON / CSV Reporting API
    path("api/reports/sales/", views.api_sales_report, name="api_sales"),
    path("api/reports/orders/", views.api_orders_report, name="api_orders"),
    path("api/reports/orders/pull/", views.api_pull_orders, name="api_pull_orders"),
    path("api/reports/system/", views.api_system_report, name="api_system"),
    path("api/reports/runs/", views.api_report_runs, name="api_runs"),
]
