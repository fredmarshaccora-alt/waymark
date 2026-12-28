"""The buttons and files: second taps, opening and sharing GPX, refused location, and screen sizes."""
import pytest
from common import go, open_file, phone, ridge, sheet, stored

AGAIN = "Tap again to delete"


@pytest.fixture(scope="module")
def armed():
    """A route with its Delete button waiting for the second tap."""
    with phone() as (ctx, page):
        def arm():
            if page.evaluate("!!waymark.state().going"):
                page.click("[data-do=finish]")
                page.click("[data-do=finish]")
                page.wait_for_selector("text=Too short to keep")
            if not page.evaluate("!!waymark.state().route"):
                page.click("[data-do=library]")
                page.click("[data-id=duxford]")
            if not page.is_visible("[data-do=remove]"):
                page.click("text=More")
            page.click("[data-do=remove]")
            assert AGAIN in sheet(page)
            return ctx, page
        yield arm


def test_close_after_one_tap_on_delete(armed):
    _, page = armed()
    page.click("[aria-label=Close]")
    assert "Record" in sheet(page)
    assert AGAIN not in sheet(page)
    assert len(stored(page)) == 1
    assert page.problems == []


def test_start_after_one_tap_on_delete(armed):
    _, page = armed()
    page.click("[data-do=start]")
    assert "Finish" in sheet(page)
    assert AGAIN not in sheet(page)
    assert len(stored(page)) == 1


def test_more_after_one_tap_on_delete(armed):
    _, page = armed()
    page.click("text=More")
    assert "Delete" not in sheet(page)
    assert AGAIN not in sheet(page)
    page.click("text=More")
    assert page.inner_text("[data-do=remove]") == "Delete"


def test_delete_goes_back_to_normal_by_itself(armed):
    _, page = armed()
    page.wait_for_timeout(3300)
    assert page.inner_text("[data-do=remove]") == "Delete"


def test_another_button_disarms_finish(armed):
    ctx, page = armed()
    page.click("[data-do=start]")
    go(ctx, page, 52.0925, 0.1540, wait=300)
    page.click("[data-do=finish]")
    page.click(".next")
    assert page.inner_text("[data-do=finish]") == "Finish"
    page.click("[data-do=finish]")
    assert page.evaluate("!!waymark.state().going"), "that was only the first tap"


def test_open_slide_share_and_delete_a_file(tmp_path):
    (tmp_path / "bad.gpx").write_text("not a route", encoding="utf-8")
    with phone() as (_, page):
        open_file(page, str(tmp_path / "bad.gpx"))
        page.wait_for_selector("#toast:has-text('That is not a GPX file.')")
        page.problems.clear()
        page.set_input_files("#file", ridge(tmp_path))
        page.wait_for_function("waymark.state().route?.pts.length === 20 && waymark.state().route.line.up > 0")
        assert "Ridge & <b>top</b>" in sheet(page)
        page.wait_for_selector(".profile")
        b = page.locator(".profile").bounding_box()
        page.mouse.move(b["x"] + b["width"] * 0.5, b["y"] + 20)
        page.mouse.down()
        page.mouse.move(b["x"] + b["width"] * 0.6, b["y"] + 20)
        assert "m high at 1.3 km" in page.inner_text(".scale span")
        page.mouse.up()
        assert page.inner_text(".scale span").endswith("m high")
        page.click("text=More")
        with page.expect_download() as d:
            page.click("text=Share")
        with open(d.value.path(), encoding="utf-8") as f:
            assert f.read().count("<ele>") == 20
        assert all(p["ele"] is not None for p in stored(page)[0]["pts"]), "the heights are kept"
        assert page.problems == []


def test_location_refused():
    with phone(grant=False) as (_, page):
        page.click("#me")
        page.wait_for_selector("#toast:has-text('switched off')")
        page.click("[data-do=start]")
        page.wait_for_selector(".off:has-text('switched off')")
        page.wait_for_timeout(300)
        assert page.is_hidden("#toast"), "one message, not two"
        page.click("[data-do=finish]")
        page.click("[data-do=finish]")
        page.wait_for_selector("text=Too short to keep")
        assert len(stored(page)) == 1
        assert page.problems == []


@pytest.mark.parametrize("size", [(320, 568), (844, 390), (1280, 800)])
def test_nothing_runs_off_the_side(size):
    with phone(size=size) as (_, page):
        page.click("[data-do=start]")
        page.wait_for_timeout(500)
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        for name in ("pocket", "finish"):
            b = page.locator(f"[data-do={name}]").bounding_box()
            assert b["y"] + b["height"] <= size[1]
