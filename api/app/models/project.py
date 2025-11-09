from sqlalchemy import Column, String, TIMESTAMP, func
from uuid import uuid4
from .base import Base

class Project(Base):
    __tablename__ = "projects"
    id = Column(String, primary_key=True, default=lambda: str(uuid4()))
    name = Column(String, nullable=False)
    root_path = Column(String, nullable=False)
    created_at = Column(TIMESTAMP, server_default=func.now())
