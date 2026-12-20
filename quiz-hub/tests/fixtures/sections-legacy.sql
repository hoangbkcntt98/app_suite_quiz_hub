-- SQLite schema before Sections, with only synthetic data.
CREATE TABLE topics (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE topic_levels (
  id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES topics(id),
  name TEXT NOT NULL, name_key TEXT NOT NULL, UNIQUE(topic_id, name_key), UNIQUE(id, topic_id)
) STRICT;
CREATE TABLE questions (
  id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES topics(id),
  question TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('single', 'multiple')),
  reviewed INTEGER NOT NULL DEFAULT 0 CHECK(reviewed IN (0, 1)),
  difficulty TEXT CHECK(difficulty IN ('easy', 'medium', 'hard'))
) STRICT;
CREATE INDEX questions_topic_idx ON questions(topic_id);
CREATE INDEX questions_review_idx ON questions(reviewed, difficulty) WHERE reviewed = 1;
CREATE UNIQUE INDEX questions_id_topic_idx ON questions(id, topic_id);
CREATE TABLE question_levels (
  question_id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL, level_id INTEGER NOT NULL,
  FOREIGN KEY (question_id, topic_id) REFERENCES questions(id, topic_id) ON DELETE CASCADE,
  FOREIGN KEY (level_id, topic_id) REFERENCES topic_levels(id, topic_id)
) STRICT;
CREATE INDEX question_levels_level_idx ON question_levels(level_id, topic_id);
CREATE TABLE answers (
  id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, text TEXT NOT NULL, correct INTEGER NOT NULL CHECK(correct IN (0, 1)),
  note TEXT, UNIQUE(question_id, position)
) STRICT;
CREATE TABLE explanations (
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  model TEXT NOT NULL, text TEXT NOT NULL,
  PRIMARY KEY(question_id, model)
) STRICT;

INSERT INTO topics VALUES (1, 'Synthetic Topic', 'synthetic topic'), (2, 'Other Topic', 'other topic');
INSERT INTO topic_levels VALUES
  (1, 1, 'Synthetic Level', 'synthetic level'), (2, 1, 'Sibling Level', 'sibling level'),
  (3, 2, 'Other Level', 'other level');
INSERT INTO questions VALUES (1, 1, 'Synthetic question?', 'single', 1, 'medium');
INSERT INTO question_levels VALUES (1, 1, 1);
INSERT INTO answers VALUES (1, 1, 1, 'Yes', 1, 'Synthetic note'), (2, 1, 2, 'No', 0, NULL);
INSERT INTO explanations VALUES (1, 'synthetic-model', 'Synthetic explanation');
