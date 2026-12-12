"""Create the device-safe publish input and wake its cloud publisher on local edits."""
import json
import os
import threading

from sources import RECORDS, now
def select_fields(row, fields):
    return {k: row[k] for k in fields.split() if k in row}


import relay_sync
from relay_sync import plan_for_android, phone_catalog


def phone_data(state, grants=None):
    grants=relay_sync.study_permissions() if grants is None else grants
    known={row["id"] for row in state["projects"]}
    projects=[dict(row,wikiProject=True,knownProject=row["id"] in known) if row.get("wikiReview") else row
              for row in state.get("studyProjects",state["projects"])]
    extended="association" in grants.get("allGroups",())
    activities=state.get("studyActivities",state["activities"]) if extended else state["activities"]
    fields = "id revision cloudRevision sourceLabel title kind date start end slot place week status periods warnings"
    events = []
    for event in state["events"]:
        row = select_fields(event, fields)
        row["transfers"] = [select_fields(t, "first second minutes origin destination") for t in event.get("transfers", [])]
        events.append(row)
    return dict(version=1, captured=now(), semester=state["semester"], fromDate=state["fromDate"],
                events=events, changes=state.get("changes",[]), cloudChanges=state.get("cloudChanges",[]), periodTimes=state["periodTimes"], plan=plan_for_android(state.get("plan",{}),grants,events),
                wikiCatalog=phone_catalog(state.get("docs",[])),
                tasks=[select_fields(t, "id revision cloudRevision title due done") for t in state.get("tasks", [])],
                projects=relay_sync.project_fields(projects,grants),
                wikiChanges=relay_sync.wiki_changes(state,grants),
                activities=[dict(select_fields(a, "id revision cloudRevision title group category date until time timing status next sourceLabel archived"),**({"projectedActivity":True} if extended else {})) for a in activities],
                unscheduled=[select_fields(r, "id revision cloudRevision title kind weeks status note") for r in state["unscheduled"]])


def atomic(path, data):
    temp = path.with_name(path.name + ".tmp")
    temp.write_bytes(data)
    os.replace(temp, path)


# Dedicated export contains display data only, never phone credentials or repository files.
EXPORT_FILE = RECORDS / "publish" / "dashboard.json"
wake_publisher = threading.Event()
export_lock = threading.Lock()


def publish_file(snapshot):
    with export_lock:
        data = phone_data(snapshot())
        try:
            previous = json.loads(EXPORT_FILE.read_text(encoding="utf8"))
        except (FileNotFoundError, ValueError, UnicodeError):
            previous = {}
        if "captured" in previous and dict(previous, captured=data["captured"]) == data:
            return previous["captured"]
        EXPORT_FILE.parent.mkdir(parents=True, exist_ok=True)
        atomic(EXPORT_FILE, json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf8"))
        return data["captured"]


export_error = ""


def export_worker(snapshot):
    global export_error
    while True:
        wake_publisher.clear()
        try:
            publish_file(snapshot)
            relay_sync.attempt(EXPORT_FILE)
            relay_sync.migrate_existing_phone()
            export_error = ""
        except Exception as exc:
            export_error = str(exc)
        wake_publisher.wait(30)
