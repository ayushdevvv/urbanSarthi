"""The website is served by Vercel. This server only answers the API and says so plainly for anything else."""


def test_unknown_api_address_is_a_plain_404(client):
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/json")


def test_website_pages_are_not_served_by_the_api(client):
    assert client.get("/authority/traffic-lab").status_code == 404
