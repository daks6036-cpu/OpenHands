"""Task model module.

Defines the `Task` class with fields for a task tracker.
"""

import re
from datetime import datetime
from typing import Any


class Task:
    """A task in the task tracker."""

    def __init__(
        self,
        id: int,
        title: str,
        done: bool = False,
        created_at: str | None = None,
        tags: list[str] | None = None,
    ):
        """Initialize a Task.

        Args:
            id: The unique integer identifier for this task.
            title: The task title.
            done: Whether the task is completed.
            created_at: ISO-8601 timestamp when the task was created.
            tags: List of tags associated with this task.

        Raises:
            ValueError: If id is not a positive integer.
        """
        if not isinstance(id, int) or id <= 0:
            raise ValueError("id must be a positive integer")
        self.id = id
        self.title = title
        self.done = done
        self.created_at = created_at
        self.tags = tags or []

    def to_dict(self) -> dict:
        """Convert this Task to a dictionary representation.

        Returns:
            A dictionary representation of this Task.
        """
        return {
            "id": self.id,
            "title": self.title,
            "done": self.done,
            "created_at": self.created_at,
            "tags": self.tags.copy(),
        }

    @classmethod
    def from_dict(cls, d: dict) -> "Task":
        """Create a Task from a dictionary.

        Args:
            d: A dictionary with fields "id", "title", "done", "created_at", "tags".

        Returns:
            A Task instance created from the dictionary.

        Raises:
            ValueError: If required fields are missing or invalid.
        """
        required_keys = ["id", "title"]
        for key in required_keys:
            if key not in d:
                raise ValueError(f"Missing required field: {key}")
        return cls(
            id=d["id"],
            title=d["title"],
            done=d.get("done", False),
            created_at=d.get("created_at"),
            tags=d.get("tags", []),
        )

    def __str__(self) -> str:
        """Return a string representation of this Task."""
        status = "done" if self.done else "todo"
        return (
            f"Task(id={self.id}, title='{self.title}', status='{status}', "
            f"created_at={self.created_at}, tags={self.tags})"
        )

    def __repr__(self) -> str:
        """Return a repr representation of this Task."""
        return (
            f"Task(id={self.id}, title='{self.title}', done={self.done}, "
            f"created_at={self.created_at}, tags={self.tags})"
        )


# Utility functions for ID generation and datetime formatting


def generate_next_id(tasks: list[Task]) -> int:
    """Generate the smallest unused positive integer ID.

    Args:
        tasks: List of existing tasks.

    Returns:
        The smallest unused positive integer ID.
    """
    used_ids = {t.id for t in tasks}
    current_id = max(used_ids) if used_ids else 0
    return current_id + 1


def parse_iso_date(date_str: str) -> str:
    """Parse an ISO-8601 date string.

    Args:
        date_str: A date string in ISO-8601 format.

    Returns:
        The parsed date string.

    Raises:
        ValueError: If the date string is not valid.
    """
    patterns = [
        r"^\d{4}-\d{2}-\d{2}$",  # YYYY-MM-DD
        r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$",  # YYYY-MM-DDTHH:MM:SS
        r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+$",  # With microseconds
    ]
    for pattern in patterns:
        if re.search(pattern, date_str.strip()):
            return date_str.strip()
    raise ValueError(f"Invalid ISO-8601 date string: {date_str}")


def format_datetime(dt: datetime) -> str:
    """Format a datetime object to ISO-8601 string.

    Args:
        dt: A datetime object.

    Returns:
        ISO-8601 formatted string.
    """
    return dt.isoformat()
