insert into public.course_lessons (id, chapter, title, summary) values
  ('work', '3.1', '功', '用力沿位移方向的分量描述能量传递。'),
  ('kinetic-energy', '3.2', '动能', '理解质量和速率如何决定物体的动能。'),
  ('kinetic-energy-theorem', '3.3', '动能定理', '从合力做功，推到动能的变化。'),
  ('mechanical-energy', '3.4', '机械能守恒', '找出动能与势能相互转化时的守恒条件。')
on conflict (id) do update set chapter = excluded.chapter, title = excluded.title, summary = excluded.summary;

insert into learning_private.assessment_points (lesson_id, id, criteria) values
  ('kinetic-energy-theorem', 'force', '说明质量恒定，并选择沿运动轴的合力分量。'),
  ('kinetic-energy-theorem', 'substitution', '由位移和速度的微分定义，或带适用条件的链式法则，说明速度换元。'),
  ('kinetic-energy-theorem', 'integration', '用始末状态做积分上下限，并解释所得动能差。')
on conflict (lesson_id, id) do update set criteria = excluded.criteria;
