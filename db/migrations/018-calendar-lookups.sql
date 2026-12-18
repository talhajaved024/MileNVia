-- Report shortcuts and ISO weekdays for calendar headings.
INSERT INTO lookup_options(kind,code,label,position) VALUES
 ('reportRanges', '7', 'Last 7 days', 1),
 ('reportRanges', '30', 'Last 30 days', 2),
 ('reportRanges', '90', 'Last 90 days', 3),
 ('weekdays', '1', 'Mon', 1),
 ('weekdays', '2', 'Tue', 2),
 ('weekdays', '3', 'Wed', 3),
 ('weekdays', '4', 'Thu', 4),
 ('weekdays', '5', 'Fri', 5),
 ('weekdays', '6', 'Sat', 6),
 ('weekdays', '7', 'Sun', 7);
