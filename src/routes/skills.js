'use strict';

const { Router } = require('express');
const store = require('../store');

const router = Router();
const MAX_SKILL_NAME_LENGTH = 100;
const MAX_SKILL_DESCRIPTION_LENGTH = 500;
const MAX_SKILL_CONTENT_LENGTH = 32_000;

function validateSkillFields(body) {
  if (typeof body.name !== 'string' || !body.name.trim()) {
    return 'name is required';
  }
  if (body.name.length > MAX_SKILL_NAME_LENGTH) {
    return `name must be at most ${MAX_SKILL_NAME_LENGTH} characters`;
  }
  if (body.description !== undefined && typeof body.description !== 'string') {
    return 'description must be a string';
  }
  if ((body.description || '').length > MAX_SKILL_DESCRIPTION_LENGTH) {
    return `description must be at most ${MAX_SKILL_DESCRIPTION_LENGTH} characters`;
  }
  if (body.content !== undefined && typeof body.content !== 'string') {
    return 'content must be a string';
  }
  if ((body.content || '').length > MAX_SKILL_CONTENT_LENGTH) {
    return `content must be at most ${MAX_SKILL_CONTENT_LENGTH} characters`;
  }
  return null;
}

// GET /api/skills
router.get('/', (req, res) => {
  res.json(store.listSkills());
});

// POST /api/skills
router.post('/', (req, res) => {
  const { name, content, description, enabled } = req.body || {};
  const validationError = validateSkillFields(req.body || {});
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }
  const skill = store.createSkill({
    name: name.trim(),
    content: typeof content === 'string' ? content : '',
    description: typeof description === 'string' ? description : '',
    enabled: typeof enabled === 'boolean' ? enabled : true,
  });
  res.status(201).json(skill);
});

// GET /api/skills/:id
router.get('/:id', (req, res) => {
  const skill = store.getSkill(req.params.id);
  if (!skill) return res.status(404).json({ error: 'Not found' });
  res.json(skill);
});

// PATCH /api/skills/:id
router.patch('/:id', (req, res) => {
  const { name, content, description, enabled } = req.body || {};
  const current = store.getSkill(req.params.id);
  if (!current) return res.status(404).json({ error: 'Not found' });
  const candidate = {
    name: name === undefined ? current.name : name,
    content: content === undefined ? current.content : content,
    description: description === undefined ? current.description : description,
  };
  const validationError = validateSkillFields(candidate);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }
  const updates = {};
  if (typeof name === 'string') updates.name = name.trim();
  if (typeof content === 'string') updates.content = content;
  if (typeof description === 'string') updates.description = description;
  if (typeof enabled === 'boolean') updates.enabled = enabled;
  const updated = store.updateSkill(req.params.id, updates);
  if (!updated) return res.status(404).json({ error: 'Not found' });
  res.status(200).json(updated);
});

// DELETE /api/skills/:id
router.delete('/:id', (req, res) => {
  const ok = store.deleteSkill(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Not found' });
  res.status(204).end();
});

module.exports = router;
