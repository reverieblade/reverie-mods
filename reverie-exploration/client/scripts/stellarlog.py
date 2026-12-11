# -*- coding: utf-8 -*-
# Reverie's Exploration, the Stellar Log (Python 2.7), ported from Scarlet's
# tools/ClientMods/ingame/evejs_stellarlog.py. The server sends this at login through Reverie's
# login scripts, after a preamble that sets REVERIE_DATA (this mod's clientData from defs/layer.js).
#
# The pilot's record of every system they have surveyed, one page per system:
#
#   - the survey log on the left: every report the pilot's probes sent back, newest first under
#     a bar for each day. Selecting one shows the report on the right, and the list is asked
#     again every few seconds while the window is open.
#   - the main page on the right (the Main Page button): how many systems, firsts and surveys
#     the log holds, and every system on record, each a way into its page.
#   - a system's page: a banner washed in the colour of the system's star with the star's
#     picture, a row of pictures of the star and of the planets in orbit order (dimmed until
#     surveyed, each a way down to its entry), then the star, the planets (with the type picture
#     and what each survey probe recorded), the fields the pilot surveyed, and every survey on
#     record.
#   - the catalogue (the Catalogue button): the kinds of planet, planet feature, field and star
#     the pilot has surveyed, and every planet surveyed.
#
# Left out of Scarlet's window, because it belongs to the hyperweave: seals and glyph rows,
# familiarity, depth, phenomena, points of interest, rare worlds, connections, and who holds a
# system.
#
# The server is asked through calls on dynamicItemService that answer in JSON
# (ReverieExplorationStellarLog, ReverieExplorationStellarSystem, ReverieExplorationCatalogue,
# ReverieExplorationLog, ReverieExplorationReport). The server decides what a page may show,
# and this window only draws it.
#
# Styling follows the client's own windows: EVE label classes, colours from carbonui.TextColor
# and the theme, no glow. Errors go to the client log under "reverie.exploration.stellar" and
# never reach the player.
# Reverie Core sends a mod's scripts as one source, so everything below sits inside one function
# and none of its names can replace a name of exploration.py's.
def _reverie_stellar_log():
    import sys
    import json
    import math
    import time
    import logging
    import traceback

    _log = logging.getLogger('reverie.exploration.stellar')

    try:
        _DATA = REVERIE_DATA
    except NameError:
        _DATA = {}

    STATE = getattr(sys, '_reverie_exploration_stellar', None)
    if STATE is None:
        STATE = {}
        sys._reverie_exploration_stellar = STATE

    WINDOW_ID = 'ReverieStellarLog'
    NEOCOM_BTN_ID = 'reverieStellarLog'
    NEOCOM_ICON = 'res:/UI/Texture/WindowIcons/systems.png'

    INDEX_WIDTH = 300
    STRIP_H = 108
    STRIP_CELL = 84
    BANNER_H = 182
    POLL_MS = 5000

    _warned = set()


    def log(message):
        try:
            _log.info(message)
        except Exception:
            pass


    def log_exc(where):
        """One line in the client log for each place that fails, however often it fails."""
        if where in _warned:
            return
        _warned.add(where)
        try:
            _log.exception('%s failed', where)
        except Exception:
            pass


    def builtin(name):
        import __builtin__
        return getattr(__builtin__, name, None)


    def remote(name, *args):
        """A call on the server's dynamicItemService that answers in JSON."""
        raw = getattr(builtin('sm').RemoteSvc('dynamicItemService'), name)(*args)
        if isinstance(raw, str):
            raw = raw.decode('utf-8')
        data = json.loads(raw) if raw else {}
        return data if isinstance(data, dict) else {}


    def eve_rgba(read, fallback):
        """One of the client's own colours as a tuple (TextColor and theme colours are objects)."""
        try:
            value = read()
            value = getattr(value, 'rgba', value)
            return tuple(float(part) for part in value)[:4]
        except Exception:
            return fallback


    def _text_color(name):
        from carbonui import TextColor
        return getattr(TextColor, name)


    def _eve_color(name):
        from eve.client.script.ui import eveColor
        return getattr(eveColor, name)


    def _theme_color(name):
        from eve.client.script.ui import eveThemeColor
        return getattr(eveThemeColor, name)


    # The palette of the client's own windows, read at load so the log follows the pilot's theme.
    COLOR_TEXT = eve_rgba(lambda: _text_color('NORMAL'), (1.0, 1.0, 1.0, 0.75))
    COLOR_BRIGHT = eve_rgba(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
    COLOR_DIM = eve_rgba(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
    COLOR_COOL = eve_rgba(lambda: _theme_color('THEME_ACCENT'), (0.345, 0.655, 0.749, 1.0))
    COLOR_WARM = eve_rgba(lambda: _text_color('WARNING'), (0.953, 0.565, 0.345, 1.0))
    COLOR_GOLD = eve_rgba(lambda: _eve_color('SAND_YELLOW'), (1.0, 0.722, 0.271, 1.0))
    COLOR_LINE = (1.0, 1.0, 1.0, 0.10)    # EVE's dividers: a flat white hairline
    COLOR_PANEL = (0.0, 0.0, 0.0, 0.25)   # carbonui.control.section.COLOR_BG
    # A report or field with no picture of its own is shown by what it holds: an ore, an ice, a gas.
    LOOK_PICTURES = {'rock': 1230, 'ice': 16264, 'gas': 25268}

    # The looks of server/lib/places.js (STARS, PLANETS).
    STAR_COLORS = {
        'yellow': (1.0, 0.86, 0.45), 'orange': (1.0, 0.62, 0.28), 'red giant': (1.0, 0.38, 0.25),
        'blue': (0.45, 0.70, 1.0), 'white': (0.90, 0.95, 1.0), 'bright blue': (0.50, 0.80, 1.0),
        'pink': (1.0, 0.55, 0.75), 'bright orange': (1.0, 0.70, 0.30), 'small pink': (1.0, 0.60, 0.80),
        'radiant orange': (1.0, 0.55, 0.20), 'small blue': (0.55, 0.75, 1.0), 'small yellow': (1.0, 0.86, 0.45),
        'white dwarf': (0.90, 0.95, 1.0), 'turbulent blue subgiant': (0.40, 0.62, 1.0),
        'gold immanence': (1.0, 0.80, 0.35), 'divine immanence': (1.0, 0.92, 0.70),
        'fruitful immanence': (0.95, 0.55, 0.30), 'glory immanence': (1.0, 0.45, 0.35),
        'disrupted small blue': (0.55, 0.75, 1.0), 'captured small blue': (0.55, 0.75, 1.0),
    }
    PLANET_COLORS = {
        'temperate': (0.45, 0.82, 0.52), 'ice': (0.75, 0.90, 1.0), 'gas': (0.95, 0.75, 0.45),
        'oceanic': (0.30, 0.60, 1.0), 'lava': (1.0, 0.42, 0.22), 'barren': (0.72, 0.66, 0.60),
        'storm': (0.60, 0.65, 0.95), 'plasma': (0.95, 0.45, 0.90), 'shattered': (1.0, 0.55, 0.20),
    }
    ROMAN_STEPS = ((1000, u'M'), (900, u'CM'), (500, u'D'), (400, u'CD'), (100, u'C'), (90, u'XC'), (50, u'L'),
                   (40, u'XL'), (10, u'X'), (9, u'IX'), (5, u'V'), (4, u'IV'), (1, u'I'))


    def roman(number):
        left = max(0, int(number or 0))
        out = u''
        for value, letters in ROMAN_STEPS:
            while left >= value:
                out += letters
                left -= value
        return out


    UI_ERROR = None
    try:
        from carbonui import uiconst
        from carbonui.primitives.container import Container
        from carbonui.primitives.containerAutoSize import ContainerAutoSize
        from carbonui.primitives.vectorlinetrace import VectorLineTrace
        from carbonui.primitives.gradientSprite import GradientSprite
        from carbonui.primitives.fill import Fill
        from carbonui.primitives.sprite import Sprite
        from carbonui.control.window import Window
        from carbonui.control.button import Button
        from carbonui.control.scrollContainer import ScrollContainer
        from eve.client.script.ui.control import eveLabel
        from eve.client.script.ui.control.eveLabel import EveLabelMedium, EveLabelSmall, EveCaptionLarge
    except Exception:
        UI_ERROR = traceback.format_exc()
        log('ui unavailable:\n' + UI_ERROR)


    def eve_label(name, fallback):
        """An EVE label class by name, or the nearest one this client has."""
        try:
            return getattr(eveLabel, name)
        except Exception:
            return getattr(eveLabel, fallback)


    FlowContainer = None
    try:
        from carbonui.primitives.flowcontainer import FlowContainer
    except Exception:
        log('flow container unavailable, the picture strip is set in fixed rows')

    ItemIcon = None
    try:
        from eve.client.script.ui.control.itemIcon import ItemIcon
    except Exception:
        log('item icons unavailable')


    # ------------------------------------------------------------------ small helpers

    def clamp(x, lo=0.0, hi=1.0):
        return lo if x < lo else hi if x > hi else x


    def faded(color, alpha):
        return (color[0], color[1], color[2], alpha)


    def rgba(rgb, alpha=1.0):
        return (rgb[0], rgb[1], rgb[2], alpha)


    def star_rgb(look):
        return STAR_COLORS.get(unicode(look or u''), (1.0, 0.86, 0.6))


    # The sun pictures of the Agency's system cards (300 x 86, the star's limb on the right and clear
    # to the left), one for each common star look.
    SUN_PICTURE_DIR = 'res:/ui/texture/classes/agency/sunbackgrounds/'
    SUN_PICTURES = {
        'yellow': 'sun_yellow_01a', 'orange': 'sun_orange_01a', 'red giant': 'sun_red_01a', 'blue': 'sun_blue_01a',
        'white': 'sun_white_01a', 'bright blue': 'sun_blue_sun_01a', 'pink': 'sun_pink_hazy_01a',
        'bright orange': 'sun_orange_sun_01a', 'small pink': 'sun_pink_sun_small_01a',
        'radiant orange': 'sun_orange_radiating_01a', 'small blue': 'sun_blue_small_01a',
        'small yellow': 'sun_yellow_01a', 'white dwarf': 'sun_white_01a',
    }


    def sun_picture(parent, look, height):
        """The star's picture across the right of a banner `height` tall, kept to the picture's shape."""
        name = SUN_PICTURES.get(unicode(look or u''), 'sun_yellow_01a')
        try:
            return Sprite(parent=parent, align=uiconst.TOPRIGHT, width=int(round(height * 300.0 / 86.0)), height=int(height),
                          texturePath=SUN_PICTURE_DIR + name + '.png', state=uiconst.UI_DISABLED)
        except Exception:
            log_exc('sun picture %s' % name)
            return None


    def day(iso):
        """An ISO time as the client writes dates (2026.11.21)."""
        text = unicode(iso or u'')
        return text[:10].replace(u'-', u'.') if len(text) >= 10 else u''


    def thousands(value):
        try:
            return u'{:,}'.format(int(round(float(value))))
        except Exception:
            return unicode(value)


    def km(metres):
        return u'%s km' % thousands(float(metres or 0) / 1000.0)


    def times_word(count):
        count = int(count or 0)
        return u'once' if count == 1 else u'twice' if count == 2 else u'%d times' % count


    def ellipse(cx, cy, rx, ry, steps=96):
        points = []
        for index in range(steps):
            angle = 2.0 * math.pi * index / steps
            points.append((cx + rx * math.sin(angle), cy - ry * math.cos(angle)))
        return points


    def disc(parent, cx, cy, radius, color):
        """A filled disc: a ring as thick as its own radius."""
        size = int(math.ceil(2 * radius + 4))
        line = VectorLineTrace(parent=parent, align=uiconst.TOPLEFT, left=int(cx - size / 2.0), top=int(cy - size / 2.0),
                               width=size, height=size, lineWidth=max(1.0, radius), isLoop=True, state=uiconst.UI_DISABLED)
        line.Flush()
        for point in ellipse(size / 2.0, size / 2.0, radius / 2.0, radius / 2.0, 32):
            line.AddPoint(point, color)
        return line


    # Text uses the client's own label classes only (eve.client.script.ui.control.eveLabel), never a
    # custom font size or letter spacing, so it reads like every other EVE window and follows the
    # pilot's font size setting. The `size` the callers pass only picks the nearest EVE class.

    def caption(parent, text, color=None, align=None, size=10, space=2, **kw):
        """A small heading in EVE's header style (EveHeaderSmall/Medium, upper case), or, for a data
        line (space below 2), a small secondary label in the ordinary face."""
        if space < 2:
            cls = EveLabelSmall
        else:
            cls = eve_label('EveHeaderMedium', 'EveLabelMedium') if size >= 11 else eve_label('EveHeaderSmall', 'EveLabelSmall')
        return cls(parent=parent, align=uiconst.CENTERLEFT if align is None else align, text=text,
                   color=COLOR_DIM if color is None else color, state=uiconst.UI_DISABLED, **kw)


    def reading(parent, text, size=26, align=None, color=None, **kw):
        """A figure in EVE's caption style."""
        if size >= 24:
            cls = EveCaptionLarge
        elif size >= 18:
            cls = eve_label('EveCaptionMedium', 'EveCaptionLarge')
        else:
            cls = eve_label('EveCaptionSmall', 'EveLabelLarge')
        return cls(parent=parent, align=uiconst.TOPLEFT if align is None else align, text=text,
                   color=COLOR_BRIGHT if color is None else color, state=uiconst.UI_DISABLED, **kw)


    def body(parent, text=u'', size=13, color=None, bold=False, align=None, **kw):
        """A one-line label: EveLabelSmall/Medium/Large (bold for names), EveCaptionSmall above that."""
        if size >= 16:
            cls = eve_label('EveCaptionSmall', 'EveLabelLarge')
        elif size >= 13:
            cls = eve_label('EveLabelLargeBold', 'EveLabelLarge') if bold else eve_label('EveLabelLarge', 'EveLabelMedium')
        elif size >= 11:
            cls = eve_label('EveLabelMediumBold', 'EveLabelMedium') if bold else EveLabelMedium
        else:
            cls = eve_label('EveLabelSmallBold', 'EveLabelSmall') if bold else EveLabelSmall
        if color is None:
            color = COLOR_BRIGHT if bold else COLOR_TEXT
        return cls(parent=parent, align=uiconst.CENTERLEFT if align is None else align, text=text,
                   color=color, state=uiconst.UI_DISABLED, **kw)


    def para(parent, text, color=None, small=False, **kw):
        """A wrapping paragraph."""
        cls = EveLabelSmall if small else EveLabelMedium
        return cls(parent=parent, align=uiconst.TOTOP, text=text, color=COLOR_TEXT if color is None else color,
                   state=uiconst.UI_NORMAL, **kw)


    def columns(parent, values, widths, colors=None, height=16, padTop=0):
        """One line of short values in fixed columns, so rows of the same kind read as a table and no
        phrase is written out again on every row. Empty values are skipped. `colors` is one colour
        (a tuple) for all, or a list with one colour or None per value."""
        line = Container(parent=parent, align=uiconst.TOTOP, height=height, padTop=padTop, state=uiconst.UI_DISABLED)
        left = 0
        for index, value in enumerate(values):
            color = (colors[index] if index < len(colors) else None) if isinstance(colors, list) else colors
            if value:
                caption(line, value, color=color, align=uiconst.TOPLEFT, size=9, space=1, left=left)
            left += widths[index] if index < len(widths) else 0
        return line


    def sweep(parent, color, alpha, reverse=False):
        """A wash of colour across a banner that fades away to one side, kept faint the way EVE
        tints its own window headers."""
        alpha = alpha * 0.5
        stops = [(0.0, alpha), (0.7, 0.0), (1.0, 0.0)] if not reverse else [(0.0, 0.0), (0.3, 0.0), (1.0, alpha)]
        return GradientSprite(parent=parent, align=uiconst.TOALL, state=uiconst.UI_DISABLED,
                              rgbData=[(0.0, color[:3]), (1.0, color[:3])], alphaData=stops)


    def icon(parent, typeID, size, hint=None, opacity=1.0, state=None, **layout):
        if ItemIcon is None or not typeID:
            return None
        try:
            made = ItemIcon(parent=parent, typeID=int(typeID), width=size, height=size,
                            state=uiconst.UI_NORMAL if state is None else state, **layout)
            if hint:
                try:
                    made.hint = hint
                except Exception:
                    pass
            if opacity < 1.0:
                try:
                    made.opacity = opacity
                except Exception:
                    pass
            return made
        except Exception:
            pass
        # ItemIcon can fail before a character is in space, so the plain picture is drawn instead:
        # by type, or for our own types by the icon the type names.
        attempts = (lambda: {'typeID': int(typeID)}, lambda: {'icon': __import__('evetypes').GetIconID(int(typeID))})
        for attempt in attempts:
            try:
                from eve.client.script.ui.control.eveIcon import Icon
                made = Icon(parent=parent, size=size, width=size, height=size, ignoreSize=True,
                            state=uiconst.UI_NORMAL if state is None else state, opacity=opacity, **dict(layout, **attempt()))
                if hint:
                    made.hint = hint
                if opacity < 1.0:
                    # Icon drops the opacity keyword when it loads its texture, so it is set again here.
                    try:
                        made.opacity = opacity
                    except Exception:
                        pass
                return made
            except Exception:
                continue
        return None


    def report_picture(parent, picture, look, size, hint=None, **layout):
        """A survey log report's picture: the subject's own type, or the picture of what a field holds."""
        if picture:
            return icon(parent, picture, size, hint, state=uiconst.UI_DISABLED if not hint else None, **layout)
        if look and LOOK_PICTURES.get(unicode(look)):
            return icon(parent, LOOK_PICTURES.get(unicode(look)), size, hint, state=uiconst.UI_DISABLED if not hint else None,
                        **layout)
        return None


    def answered(data):
        """The server's answer, or raises with its message when it could not answer."""
        if data.get('ok') is False:
            raise RuntimeError(data.get('message') or u'The server did not answer.')
        return data


    # ------------------------------------------------------------------ the window

    if UI_ERROR is None:
        class SystemRow(Container):
            """One system on the main page: the star's picture, the system's name and region, its
            security status, and marks for a first on record and a complete survey."""
            default_height = 60
            default_align = uiconst.TOTOP
            default_state = uiconst.UI_NORMAL

            def ApplyAttributes(self, attributes):
                super(SystemRow, self).ApplyAttributes(attributes)
                self.row = attributes.get('row') or {}
                self.pick = attributes.get('pick')
                row = self.row
                star = row.get('star') or {}
                col = star_rgb(star.get('look'))
                self.edge = Fill(parent=Container(parent=self, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                                 align=uiconst.TOALL, padding=(0, 8, 0, 8), color=rgba(col, 1.0), state=uiconst.UI_DISABLED)
                self.edge.Hide()
                icon(self, star.get('typeID'), 42, state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=10, top=9)
                body(self, unicode(row.get('name') or u''), size=14, bold=True, align=uiconst.TOPLEFT, left=62, top=8)
                caption(self, unicode(row.get('region') or u''), color=rgba(col, 0.85), align=uiconst.TOPLEFT, size=9,
                        left=62, top=30)
                right = Container(parent=self, align=uiconst.TORIGHT, width=64, padRight=8, state=uiconst.UI_DISABLED)
                if row.get('firstOnRecord'):
                    caption(right, u'First', color=COLOR_GOLD, align=uiconst.TOPRIGHT, size=9, top=10)
                if row.get('security') is not None:
                    caption(right, u'%.1f' % float(row.get('security') or 0.0), align=uiconst.TOPRIGHT, size=9, space=1, top=27)
                if row.get('fullySurveyed'):
                    caption(right, u'Surveyed', color=faded(COLOR_COOL, 0.9), align=uiconst.TOPRIGHT, size=9, top=44)
                # Selected and hovered rows as EVE's lists show them: a flat accent fill, a faint white one.
                self.wash = Fill(parent=self, align=uiconst.TOALL, color=faded(COLOR_COOL, 0.15), state=uiconst.UI_DISABLED)
                self.wash.Hide()
                self.over = Fill(parent=self, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
                self.over.Hide()
                Fill(parent=Container(parent=self, align=uiconst.TOBOTTOM_NOPUSH, height=1, state=uiconst.UI_DISABLED),
                     align=uiconst.TOTOP, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)

            def OnClick(self, *args):
                if self.pick is not None:
                    self.pick(self.row.get('systemID'))

            def OnMouseEnter(self, *args):
                self.over.Show()

            def OnMouseExit(self, *args):
                self.over.Hide()

        class DayBar(Container):
            """The bar over a day's reports: the day on the left and a hairline under."""
            default_height = 26
            default_align = uiconst.TOTOP
            default_state = uiconst.UI_DISABLED

            def ApplyAttributes(self, attributes):
                super(DayBar, self).ApplyAttributes(attributes)
                Fill(parent=self, align=uiconst.TOALL, color=COLOR_PANEL, state=uiconst.UI_DISABLED)
                caption(self, unicode(attributes.get('label') or u''), color=COLOR_TEXT, align=uiconst.CENTERLEFT, size=9,
                        space=2, left=12)
                Fill(parent=self, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)

        class ReportRow(Container):
            """One report in the survey log: its picture, its title (with the system under it when the
            title does not name it) and the time on the right. The title is cut off at the row's edge
            rather than wrapped."""
            default_height = 46
            default_align = uiconst.TOTOP
            default_state = uiconst.UI_NORMAL

            def ApplyAttributes(self, attributes):
                super(ReportRow, self).ApplyAttributes(attributes)
                self.entry = attributes.get('entry') or {}
                self.pick = attributes.get('pick')
                entry = self.entry
                col = COLOR_COOL
                self.edge = Fill(parent=Container(parent=self, align=uiconst.TOLEFT_NOPUSH, width=3, state=uiconst.UI_DISABLED),
                                 align=uiconst.TOALL, padding=(0, 6, 0, 6), color=faded(col, 1.0), state=uiconst.UI_DISABLED)
                self.edge.Hide()
                stamp = unicode(entry.get('time') or u'')
                # The words sit in a layer of their own, so the shades below run the row's full width.
                inner = Container(parent=self, align=uiconst.TOALL, state=uiconst.UI_DISABLED)
                right = Container(parent=inner, align=uiconst.TORIGHT, width=64, padRight=10, state=uiconst.UI_DISABLED)
                caption(right, stamp[11:16], align=uiconst.TOPRIGHT, size=9, space=1, top=7)
                # The subject's picture at the head of the row.
                report_picture(Container(parent=inner, align=uiconst.TOLEFT, width=48, state=uiconst.UI_DISABLED),
                               entry.get('picture'), entry.get('look'), 32, align=uiconst.CENTERLEFT, left=12)
                words = Container(parent=inner, align=uiconst.TOALL, padLeft=4, clipChildren=True, state=uiconst.UI_DISABLED)
                title = unicode(entry.get('title') or u'')
                system = unicode(entry.get('system') or u'')
                # The system under the title only when the title does not already name it ("Jita IV"
                # needs no "Jita" beneath it), so the same name is not written twice on every row.
                named = bool(system) and title.startswith(system)
                body(words, title, size=12, bold=True, align=uiconst.TOPLEFT if not named else uiconst.CENTERLEFT,
                     top=6 if not named else 0)
                if system and not named:
                    caption(words, system, align=uiconst.TOPLEFT, size=9, space=1, top=25)
                # Every other row a shade lighter, the chosen row tinted, the hovered one lit.
                if attributes.get('stripe'):
                    Fill(parent=self, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.02), state=uiconst.UI_DISABLED)
                self.wash = GradientSprite(parent=self, align=uiconst.TOALL, state=uiconst.UI_DISABLED,
                                           rgbData=[(0.0, col[:3]), (1.0, col[:3])],
                                           alphaData=[(0.0, 0.16), (1.0, 0.04)])
                self.wash.Hide()
                self.over = Fill(parent=self, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
                self.over.Hide()

            def OnClick(self, *args):
                if self.pick is not None:
                    self.pick(self.entry.get('id'))

            def OnMouseEnter(self, *args):
                self.over.Show()

            def OnMouseExit(self, *args):
                self.over.Hide()

            def mark(self, chosen):
                if chosen:
                    self.edge.Show()
                    self.wash.Show()
                else:
                    self.edge.Hide()
                    self.wash.Hide()

        class StellarLogWindow(Window):
            default_windowID = WINDOW_ID
            default_name = WINDOW_ID
            default_caption = u'Stellar Log'
            default_width = 1100
            default_height = 780
            default_minSize = (900, 560)
            default_isStackable = False
            default_iconNum = NEOCOM_ICON

            def ApplyAttributes(self, attributes):
                super(StellarLogWindow, self).ApplyAttributes(attributes)
                self.wanted = attributes.get('systemID')
                self.reportRows = []
                self.reportEntries = []
                self.reportID = None
                self.report = None
                self.newest = u''
                self.view = None
                self.data = None
                self.page = None
                self.catalogue = None
                self.catFilter = None
                self.catCards = []
                self.anchors = {}
                self.chosen = None
                self.pollGen = 0
                try:
                    self.SetMinSize(self.default_minSize)
                except Exception:
                    pass
                try:
                    self.Layout()
                    if attributes.get('sync'):
                        self.Reload()
                    else:
                        import uthread
                        uthread.new(self.Reload)
                except Exception:
                    log_exc('StellarLogWindow.ApplyAttributes')

            # -------------------------------------------------- layout

            def Layout(self):
                # The left column is the survey log: a cap bar with a count, rows grouped under a bar
                # for each day, and the selected row tinted with an edge.
                left = Container(parent=self.content, align=uiconst.TOLEFT, width=INDEX_WIDTH, padRight=2)
                Fill(parent=Container(parent=self.content, align=uiconst.TOLEFT, width=1, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                self.right = Container(parent=self.content, align=uiconst.TOALL, padLeft=2)

                head = Container(parent=left, align=uiconst.TOTOP, height=36, state=uiconst.UI_DISABLED)
                Fill(parent=head, align=uiconst.TOALL, color=COLOR_PANEL, state=uiconst.UI_DISABLED)
                caption(head, u'Survey Log', color=COLOR_BRIGHT, align=uiconst.CENTERLEFT, size=11, space=3, left=12)
                self.countLabel = caption(head, u'', align=uiconst.CENTERRIGHT, size=9, space=1, left=12)
                Fill(parent=head, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                footer = Container(parent=left, align=uiconst.TOBOTTOM, height=34, padding=(8, 4, 8, 4))
                Fill(parent=Container(parent=left, align=uiconst.TOBOTTOM, height=1, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                Button(parent=footer, label=u'Main Page', align=uiconst.TOLEFT, func=lambda *args: self.ShowMain())
                Button(parent=footer, label=u'Catalogue', align=uiconst.TOLEFT, padLeft=6, func=lambda *args: self.ShowCatalogue())
                scroll = ScrollContainer(parent=left, align=uiconst.TOALL)
                self.list = ContainerAutoSize(parent=scroll, align=uiconst.TOTOP)

                self.pageScroll = ScrollContainer(parent=self.right, align=uiconst.TOALL)
                self.pageBody = ContainerAutoSize(parent=self.pageScroll, align=uiconst.TOTOP, alignMode=uiconst.TOTOP)
                para(self.pageBody, u'Reading your stellar log...', color=COLOR_DIM, padding=(24, 24, 24, 0))

            def FillReports(self, data):
                """The survey log in the left column, newest first, under a bar for each day."""
                self.list.Flush()
                self.reportRows = []
                entries = data.get('entries') or []
                self.reportEntries = entries
                total = int(data.get('total') or len(entries))
                self.countLabel.text = (u'1 report' if total == 1 else u'%d reports' % total) if total else u''
                self.newest = data.get('newest') or u''
                # A report read here counts as read in the Survey Log window, so its button stops blinking.
                try:
                    survey_state = getattr(sys, '_reverie_exploration', None)
                    if survey_state is not None:
                        survey_state['seen'] = self.newest
                except Exception:
                    pass
                if not entries:
                    para(self.list, u'Your survey log is empty. The reports your survey probes send back are kept here, '
                                    u'with the newest at the top.', color=COLOR_DIM, small=True, padding=(12, 12, 12, 0))
                    return
                today = time.strftime('%Y.%m.%d', time.gmtime())
                groups = []
                for entry in entries:
                    stamp = unicode(entry.get('time') or u'')
                    date = stamp[:10]
                    if not groups or groups[-1][0] != date:
                        groups.append((date, []))
                    groups[-1][1].append(entry)
                for date, rows in groups:
                    # The total is at the head of the column once, so the day bars carry only the day.
                    DayBar(parent=self.list, label=u'Today' if date == today else date)
                    for index, entry in enumerate(rows):
                        self.reportRows.append(ReportRow(parent=self.list, entry=entry, stripe=index % 2 == 1,
                                                         pick=self.ShowReport))
                for row in self.reportRows:
                    row.mark(self.view == 'report' and row.entry.get('id') == self.reportID)

            def MarkReports(self, reportID):
                for row in self.reportRows or []:
                    row.mark(reportID is not None and row.entry.get('id') == reportID)

            # -------------------------------------------------- data

            def Refresh(self):
                import uthread
                uthread.new(self.Reload)

            def Reload(self):
                try:
                    data = answered(remote('ReverieExplorationStellarLog'))
                except Exception as e:
                    log_exc('stellar log')
                    if not getattr(self, 'destroyed', False):
                        self.pageBody.Flush()
                        para(self.pageBody, u'The server did not answer when your log was requested (%s).' % (e,),
                             color=COLOR_DIM, padding=(24, 24, 24, 0))
                    return
                try:
                    reports = answered(remote('ReverieExplorationLog', 200))
                except Exception:
                    log_exc('survey log')
                    reports = {}
                if getattr(self, 'destroyed', False):
                    return
                self.data = data
                self.FillReports(reports)
                self.StartPoll()
                known = [row.get('systemID') for row in data.get('systems') or []]
                view = self.view
                if self.wanted in known:
                    wanted, self.wanted = self.wanted, None
                    self.Pick(wanted, wait=True)
                elif view == 'catalogue':
                    self.ShowCatalogue(wait=True)
                elif view == 'report' and self.reportID:
                    self.ShowReport(self.reportID, wait=True)
                elif view == 'system' and self.chosen in known:
                    self.Pick(self.chosen, wait=True)
                else:
                    self.ShowMain()

            def StartPoll(self):
                """Asks for the newest report every few seconds while the window is open. When one has
                come in the list is filled again and the systems on record are read again; the page
                on the right is left as it is, unless it is the main page."""
                self.pollGen = getattr(self, 'pollGen', 0) + 1
                gen = self.pollGen

                def run():
                    import blue
                    while not getattr(self, 'destroyed', False) and self.pollGen == gen:
                        blue.pyos.synchro.SleepWallclock(POLL_MS)
                        if getattr(self, 'destroyed', False) or self.pollGen != gen:
                            return
                        try:
                            latest = answered(remote('ReverieExplorationLog', 1))
                            if (latest.get('newest') or u'') != (self.newest or u''):
                                self.FillReports(answered(remote('ReverieExplorationLog', 200)))
                                self.data = answered(remote('ReverieExplorationStellarLog'))
                                if self.view == 'main' and not getattr(self, 'destroyed', False):
                                    self.BuildMain(self.data)
                        except Exception:
                            log_exc('survey log poll')

                import uthread
                uthread.new(run)

            def Pick(self, systemID, wait=False):
                self.view = 'system'
                self.chosen = systemID
                self.reportID = None
                self.MarkReports(None)
                if wait:
                    self.LoadPage(systemID)
                else:
                    import uthread
                    uthread.new(self.LoadPage, systemID)

            # -------------------------------------------------- the main page

            def ShowMain(self):
                """The log's front page: the pilot's figures and every system on record, each a way into
                its page."""
                self.view = 'main'
                self.chosen = None
                self.reportID = None
                self.MarkReports(None)
                self.anchors = {}
                try:
                    self.BuildMain(self.data or {})
                except Exception:
                    log_exc('BuildMain')

            def BuildMain(self, data):
                self.pageBody.Flush()
                totals = data.get('totals') or {}
                banner = Container(parent=self.pageBody, align=uiconst.TOTOP, height=150, state=uiconst.UI_DISABLED)
                sweep(banner, COLOR_COOL, 0.22)
                sweep(banner, COLOR_GOLD, 0.14, reverse=True)
                Fill(parent=banner, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                text = Container(parent=banner, align=uiconst.TOALL, padding=(26, 20, 26, 10), state=uiconst.UI_DISABLED)
                caption(text, u'Kept by %s' % unicode(data.get('pilot') or u'you'), color=faded(COLOR_COOL, 0.9),
                        align=uiconst.TOPLEFT, size=10, space=3)
                EveCaptionLarge(parent=text, align=uiconst.TOPLEFT, top=16, text=u'Stellar Log', color=COLOR_BRIGHT,
                                state=uiconst.UI_DISABLED)
                firsts = int(totals.get('firsts') or 0)
                figures = [(u'Systems', unicode(totals.get('systems', 0)), COLOR_TEXT),
                           (u'Firsts', unicode(firsts), COLOR_GOLD if firsts else COLOR_TEXT),
                           (u'Surveys', unicode(totals.get('surveys', 0)), COLOR_TEXT),
                           (u'Fully surveyed', unicode(totals.get('fullySurveyed', 0)), COLOR_TEXT)]
                strip = Container(parent=text, align=uiconst.TOPLEFT, top=64, width=len(figures) * 116, height=56,
                                  state=uiconst.UI_DISABLED)
                for index, (name, value, color) in enumerate(figures):
                    cell = Container(parent=strip, align=uiconst.TOPLEFT, left=index * 116, top=0, width=112, height=56,
                                     state=uiconst.UI_DISABLED)
                    reading(cell, value, size=22, color=color)
                    caption(cell, name, align=uiconst.TOPLEFT, size=9, top=30)

                systems = data.get('systems') or []
                if not systems:
                    para(self.pageBody, u'Your stellar log is empty. Every system in which one of your survey probes '
                                        u'records a survey is entered here, and what your probes learn about the star, '
                                        u'the planets and the fields there is added to its page as you go.',
                         color=COLOR_DIM, padding=(24, 24, 24, 0))
                    return

                # The systems, each a way into its page.
                section = self.Section(u'Systems on Record')
                for row in systems:
                    SystemRow(parent=section, row=row, pick=self.Pick)
                Container(parent=self.pageBody, align=uiconst.TOTOP, height=30, state=uiconst.UI_DISABLED)
                self.ScrollTop()

            def ScrollTop(self):
                try:
                    self.pageScroll.ScrollToVertical(0)
                except Exception:
                    pass

            # -------------------------------------------------- a report

            def ShowReport(self, reportID, wait=False):
                self.view = 'report'
                self.reportID = reportID
                self.chosen = None
                self.MarkReports(reportID)
                self.anchors = {}
                if wait:
                    self.LoadReport(reportID)
                else:
                    import uthread
                    uthread.new(self.LoadReport, reportID)

            def LoadReport(self, reportID):
                try:
                    report = remote('ReverieExplorationReport', unicode(reportID))
                    if report.get('ok') is False:
                        report = {'error': report.get('message') or u'The report could not be read from the server.'}
                except Exception as e:
                    log_exc('survey report')
                    report = {'error': u'The report could not be read from the server (%s).' % (e,)}
                if getattr(self, 'destroyed', False) or self.reportID != reportID:
                    return
                try:
                    self.report = report
                    self.BuildReport(report)
                except Exception:
                    log_exc('BuildReport')

            def SystemNamed(self, name):
                """The log's row for the system of this name, or None."""
                for row in (self.data or {}).get('systems') or []:
                    if name and unicode(row.get('name') or u'') == unicode(name):
                        return row
                return None

            def BuildReport(self, report):
                """One report the way the Survey Log window shows it: the title, who recorded it, where
                and when, the status line, the report itself, then the way to the system's page."""
                self.pageBody.Flush()
                if report.get('error'):
                    para(self.pageBody, unicode(report.get('error')), color=COLOR_DIM, padding=(24, 24, 24, 0))
                    return
                col = COLOR_COOL
                banner = ContainerAutoSize(parent=self.pageBody, align=uiconst.TOTOP, alignMode=uiconst.TOTOP,
                                           state=uiconst.UI_DISABLED)
                sweep(banner, col, 0.22)
                Fill(parent=banner, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                # The subject's picture on the left of the banner, as Show Info heads a type with its own.
                has_picture = bool(report.get('picture')) or bool(LOOK_PICTURES.get(unicode(report.get('look') or u'')))
                if has_picture:
                    report_picture(Container(parent=banner, align=uiconst.TOLEFT, width=114, state=uiconst.UI_DISABLED),
                                   report.get('picture'), report.get('look'), 80, align=uiconst.TOPLEFT, left=26, top=22)
                text = ContainerAutoSize(parent=banner, align=uiconst.TOTOP, alignMode=uiconst.TOTOP,
                                         padding=(8 if has_picture else 26, 20, 26, 16), state=uiconst.UI_DISABLED)
                caption(Container(parent=text, align=uiconst.TOTOP, height=16, state=uiconst.UI_DISABLED),
                        u'Survey Report', color=faded(col, 0.95), size=10, space=3)
                EveCaptionLarge(parent=text, align=uiconst.TOTOP, padTop=2, text=unicode(report.get('title') or u''),
                                color=COLOR_BRIGHT, state=uiconst.UI_DISABLED)
                # Who recorded it, where and when, as one line of words.
                source = unicode(report.get('source') or u'')
                meta = u'Recorded by %s' % source if source else u'Recorded'
                if report.get('system'):
                    meta += u' in %s' % unicode(report.get('system'))
                if report.get('time'):
                    meta += u' at %s EVE' % unicode(report.get('time'))
                para(text, meta + u'.', color=COLOR_DIM, small=True, padTop=6)
                if report.get('status'):
                    body(Container(parent=text, align=uiconst.TOTOP, height=22, padTop=6, state=uiconst.UI_DISABLED),
                         unicode(report.get('status')), size=12, bold=True, color=faded(col, 1.0))

                box = ContainerAutoSize(parent=self.pageBody, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padding=(24, 18, 24, 0))
                for paragraph in report.get('body') or []:
                    if paragraph:
                        para(box, unicode(paragraph), padBottom=10)
                # What the report paid, set out the way a mission's rewards are.
                rewards = report.get('rewards') or []
                if rewards:
                    head = Container(parent=box, align=uiconst.TOTOP, height=24, padTop=4, state=uiconst.UI_DISABLED)
                    eve_label('EveHeaderSmall', 'EveLabelSmall')(parent=head, align=uiconst.CENTERLEFT, text=u'Rewards',
                                                                 color=COLOR_BRIGHT, state=uiconst.UI_DISABLED)
                    Fill(parent=head, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                    for reward in rewards:
                        if reward.get('label') and reward.get('label') != u'Survey':
                            caption(Container(parent=box, align=uiconst.TOTOP, height=18, padTop=8, state=uiconst.UI_DISABLED),
                                    unicode(reward.get('label')), color=faded(COLOR_GOLD, 0.95), align=uiconst.TOPLEFT, size=9,
                                    space=2)
                        line = Container(parent=box, align=uiconst.TOTOP, height=36, padTop=4, state=uiconst.UI_NORMAL)
                        icon(line, reward.get('typeID'), 32, unicode(reward.get('name') or u''), align=uiconst.CENTERLEFT, left=0)
                        body(line, u'%s x %s' % (thousands(reward.get('quantity')), unicode(reward.get('name') or u'')), size=12,
                             align=uiconst.CENTERLEFT, left=42)
                    Container(parent=box, align=uiconst.TOTOP, height=12, state=uiconst.UI_DISABLED)
                # A reward's own item is not linked a second time under it.
                paid = set(u'showinfo:%s' % reward.get('typeID') for reward in rewards if reward.get('typeID'))
                links = [link for link in report.get('links') or []
                         if link.get('href') and unicode(link.get('href')) not in paid]
                if links:
                    para(box, u'<br>'.join(u'<a href=%s>%s</a>' % (link.get('href'), link.get('text') or link.get('href'))
                                           for link in links), padBottom=10)
                # The way to the system's page is the page's one button.
                known = self.SystemNamed(report.get('system'))
                if known is not None:
                    target = known.get('systemID')
                    line = Container(parent=box, align=uiconst.TOTOP, height=30, padTop=4)
                    Button(parent=line, align=uiconst.TOLEFT, label=u'Open %s' % unicode(report.get('system') or u'System'),
                           func=lambda *args: self.Pick(target))
                Container(parent=self.pageBody, align=uiconst.TOTOP, height=30, state=uiconst.UI_DISABLED)
                self.ScrollTop()

            def LoadPage(self, systemID):
                try:
                    page = remote('ReverieExplorationStellarSystem', int(systemID))
                except Exception:
                    log_exc('stellar system')
                    return
                if getattr(self, 'destroyed', False) or self.chosen != systemID:
                    return
                if page.get('error') or page.get('ok') is False:
                    self.pageBody.Flush()
                    para(self.pageBody, unicode(page.get('error') or page.get('message') or u''), color=COLOR_DIM,
                         padding=(24, 24, 24, 0))
                    return
                try:
                    self.page = page
                    self.BuildPage(page)
                except Exception:
                    log_exc('BuildPage')

            # -------------------------------------------------- the catalogue

            def ShowCatalogue(self, wait=False):
                """Every planet the pilot has surveyed, gathered by type, with the planet features, the
                fields and the stars their probes have recorded."""
                self.view = 'catalogue'
                self.chosen = None
                self.reportID = None
                self.MarkReports(None)
                self.anchors = {}
                if wait:
                    self.LoadCatalogue()
                else:
                    import uthread
                    uthread.new(self.LoadCatalogue)

            def LoadCatalogue(self):
                try:
                    data = answered(remote('ReverieExplorationCatalogue'))
                except Exception as e:
                    log_exc('stellar catalogue')
                    if not getattr(self, 'destroyed', False):
                        self.pageBody.Flush()
                        para(self.pageBody, u'The server did not answer when your catalogue was requested (%s).' % (e,),
                             color=COLOR_DIM, padding=(24, 24, 24, 0))
                    return
                if getattr(self, 'destroyed', False) or self.view != 'catalogue':
                    return
                try:
                    self.catalogue = data
                    self.catFilter = None
                    self.BuildCatalogue(data)
                except Exception:
                    log_exc('BuildCatalogue')

            def BuildCatalogue(self, data):
                self.pageBody.Flush()
                totals = data.get('totals') or {}
                types = totals.get('types') or {}
                stars = totals.get('stars') or {}

                # The banner.
                banner = Container(parent=self.pageBody, align=uiconst.TOTOP, height=150, state=uiconst.UI_DISABLED)
                sweep(banner, COLOR_COOL, 0.22)
                sweep(banner, COLOR_GOLD, 0.12, reverse=True)
                Fill(parent=banner, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                text = Container(parent=banner, align=uiconst.TOALL, padding=(26, 20, 26, 10), state=uiconst.UI_DISABLED)
                caption(text, u'Stellar Log', color=faded(COLOR_COOL, 0.9), align=uiconst.TOPLEFT, size=10, space=3)
                EveCaptionLarge(parent=text, align=uiconst.TOPLEFT, top=16, text=u'Planetary Catalogue',
                                color=COLOR_BRIGHT, state=uiconst.UI_DISABLED)
                # What the pilot has surveyed, never out of how many.
                firsts = int(totals.get('firsts') or 0)
                figures = [(u'Planets surveyed', unicode(totals.get('planets', 0)), COLOR_TEXT),
                           (u'Planet types', unicode(int(types.get('have') or 0)), COLOR_TEXT),
                           (u'Star types', unicode(int(stars.get('have') or 0)), COLOR_TEXT),
                           (u'Firsts', unicode(firsts), COLOR_GOLD if firsts else COLOR_TEXT)]
                strip = Container(parent=text, align=uiconst.TOPLEFT, top=64, width=740, height=56, state=uiconst.UI_DISABLED)
                for index, (name, value, color) in enumerate(figures):
                    cell = Container(parent=strip, align=uiconst.TOPLEFT, left=index * 140, top=0, width=136, height=56,
                                     state=uiconst.UI_DISABLED)
                    reading(cell, value, size=22, color=color)
                    caption(cell, name, align=uiconst.TOPLEFT, size=9, top=30)

                # The planet types. The server sends nothing the pilot has not surveyed, so no card
                # stands for a kind unfound.
                section = self.Section(u'Planet Types')
                para(section, u'Every type of world your survey probes record is entered here. Select a type to list '
                              u'the planets of that kind in your log.', color=COLOR_DIM, small=True, padBottom=8)
                self.catCards = []
                self.TypeGrid(section, data.get('types') or [])

                # The planets, of the chosen type or all of them.
                self.catListSection = self.Section(u'Surveyed Planets')
                self.catList = ContainerAutoSize(parent=self.catListSection, align=uiconst.TOTOP, alignMode=uiconst.TOTOP)
                self.FillPlanetList()

                # Planet features: the traits a planetary survey reveals, unnamed until one is found.
                trait_rows = data.get('traits') or []
                if trait_rows:
                    section = self.Section(u'Planet Features', COLOR_WARM)
                    para(section, u'A planetary survey records what sets a world apart from others of its type, and each '
                                  u'feature your probes have recorded is entered here.', color=COLOR_DIM, small=True,
                         padBottom=8)
                    self.FeatureGrid(section, trait_rows, COLOR_WARM, 'planet')

                # System features: what an astrometric survey records besides the system's position.
                system_rows = data.get('systemFeatures') or []
                if system_rows:
                    section = self.Section(u'System Features', COLOR_COOL)
                    para(section, u'An astrometric survey records what sets a system apart from its neighbours, and each '
                                  u'feature your probes have recorded is entered here.', color=COLOR_DIM, small=True,
                         padBottom=8)
                    self.FeatureGrid(section, system_rows, COLOR_COOL, 'system')

                # Fields: asteroid belts, ice fields and gas clouds.
                field_rows = data.get('fields') or []
                if field_rows:
                    section = self.Section(u'Fields', COLOR_GOLD)
                    para(section, u'Each kind of field your survey probes have recorded is entered here.', color=COLOR_DIM,
                         small=True, padBottom=8)

                    def field_icon(cell, row, opacity):
                        icon(cell, LOOK_PICTURES.get(unicode(row.get('look') or u'')), 36, opacity=opacity,
                             state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=12, top=7)
                    self.FeatureGrid(section, field_rows, COLOR_GOLD, 'system', picture=field_icon)

                # The stars.
                star_rows = data.get('stars') or []
                if star_rows:
                    section = self.Section(u'Stars', COLOR_WARM)
                    per_row = 4
                    for start in range(0, len(star_rows), per_row):
                        line = Container(parent=section, align=uiconst.TOTOP, height=62, padBottom=6, state=uiconst.UI_PICKCHILDREN)
                        for star in star_rows[start:start + per_row]:
                            cell = Container(parent=line, align=uiconst.TOLEFT, width=178, padRight=6, state=uiconst.UI_NORMAL)
                            col = star_rgb(star.get('look'))
                            for grow, alpha in ((6.0, 0.10), (3.0, 0.22)):
                                disc(cell, 20, 22, 9.0 + grow, rgba(col, alpha))
                            disc(cell, 20, 22, 9.0, rgba(col, 1.0))
                            body(cell, unicode(star.get('look') or u'').capitalize(), size=12, bold=True,
                                 color=COLOR_TEXT, align=uiconst.TOPLEFT, left=42, top=6)
                            # How often it was surveyed as a figure, the rest in the tooltip.
                            seen = int(star.get('primary') or 0)
                            body(cell, thousands(seen), size=12, color=rgba(col, 1.0), align=uiconst.TOPLEFT, left=42, top=24)
                            first = star.get('first') or {}
                            hint = u'Surveyed %s' % times_word(seen)
                            if first.get('system'):
                                hint += u'<br>First surveyed in %s on %s' % (unicode(first.get('system')), day(first.get('at')))
                            cell.hint = hint
                Container(parent=self.pageBody, align=uiconst.TOTOP, height=30, state=uiconst.UI_DISABLED)
                self.ScrollTop()

            def FeatureGrid(self, section, rows, color, first_key, picture=None):
                """Cells of four across: a name and how many the pilot has found, with where the first
                was in the cell's tooltip rather than written out in every cell. `first_key` names the
                place in a row's `first` ('planet' or 'system'); `picture(cell, row, opacity)` draws a
                36 px picture."""
                per_row = 4
                for start in range(0, len(rows), per_row):
                    line = Container(parent=section, align=uiconst.TOTOP, height=50, padBottom=6, state=uiconst.UI_PICKCHILDREN)
                    for row in rows[start:start + per_row]:
                        cell = Container(parent=line, align=uiconst.TOLEFT, width=178, padRight=6, state=uiconst.UI_NORMAL)
                        first = row.get('first') or {}
                        if first.get(first_key):
                            cell.hint = u'First found at %s on %s' % (unicode(first.get(first_key)), day(first.get('at')))
                        Fill(parent=cell, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.03), state=uiconst.UI_DISABLED)
                        Fill(parent=Container(parent=cell, align=uiconst.TOLEFT_NOPUSH, width=2, state=uiconst.UI_DISABLED),
                             align=uiconst.TOALL, color=faded(color, 0.9), state=uiconst.UI_DISABLED)
                        left = 12
                        if picture is not None:
                            try:
                                picture(cell, row, 1.0)
                                left = 56
                            except Exception:
                                log_exc('feature picture')
                        body(cell, unicode(row.get('name') or u''), size=12, bold=True, color=COLOR_TEXT,
                             align=uiconst.TOPLEFT, left=left, top=6)
                        body(cell, thousands(row.get('count') or 0), size=12, color=faded(color, 1.0), align=uiconst.TOPLEFT,
                             left=left, top=24)

            def TypeGrid(self, parent, cards):
                per_row = 4
                for start in range(0, len(cards), per_row):
                    line = Container(parent=parent, align=uiconst.TOTOP, height=84, padBottom=6, state=uiconst.UI_PICKCHILDREN)
                    for card in cards[start:start + per_row]:
                        self.TypeCard(line, card)

            def TypeCard(self, parent, card):
                col = PLANET_COLORS.get(card.get('key'), (0.55, 0.60, 0.70))
                cell = Container(parent=parent, align=uiconst.TOLEFT, width=178, padRight=6, state=uiconst.UI_NORMAL)
                Fill(parent=cell, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.03), state=uiconst.UI_DISABLED)
                Fill(parent=Container(parent=cell, align=uiconst.TOLEFT_NOPUSH, width=2, state=uiconst.UI_DISABLED),
                     align=uiconst.TOALL, color=rgba(col, 0.9), state=uiconst.UI_DISABLED)
                wash = Fill(parent=cell, align=uiconst.TOALL, color=faded(COLOR_COOL, 0.15), state=uiconst.UI_DISABLED)
                wash.Hide()
                icon(cell, card.get('typeID'), 44, None, state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=10, top=8)
                name = unicode(card.get('name') or u'')
                short = name.replace(u'Planet (', u'').rstrip(u')') if name.startswith(u'Planet (') else name
                body(cell, short, size=13, bold=True, color=COLOR_TEXT, align=uiconst.TOPLEFT, left=62, top=8)
                # How many as a figure, the rest in the tooltip.
                count = int(card.get('count') or 0)
                firsts = int(card.get('firsts') or 0)
                body(cell, thousands(count), size=12, color=COLOR_GOLD if firsts else COLOR_TEXT, align=uiconst.TOPLEFT,
                     left=62, top=30)
                first = card.get('first') or {}
                key = card.get('key')
                cell.OnClick = (lambda k: (lambda *args: self.FilterPlanets(k)))(key)
                hint = u'%d surveyed' % count
                if firsts:
                    hint += u', %d of them first on record' % firsts if firsts != count else u', all first on record'
                if first.get('planet'):
                    hint += u'<br>First found at %s' % unicode(first.get('planet'))
                cell.hint = hint + u'<br>Select to list them'
                self.catCards.append({'key': key, 'wash': wash})

            def FilterPlanets(self, key):
                self.catFilter = None if self.catFilter == key else key
                for card in self.catCards:
                    if card['key'] is not None and card['key'] == self.catFilter:
                        card['wash'].Show()
                    else:
                        card['wash'].Hide()
                self.FillPlanetList()

            def FillPlanetList(self):
                self.catList.Flush()
                planets = (self.catalogue or {}).get('planets') or []
                if self.catFilter:
                    planets = [p for p in planets if p.get('key') == self.catFilter]
                if not planets:
                    para(self.catList, u'Your log holds no planets yet. Every planet one of your planetary survey probes '
                                       u'records is entered here.', color=COLOR_DIM, small=True)
                    return
                shown = planets[:200]
                # The count is already in the figures at the head of the page.
                note = u'The planets in your log, newest first.' if not self.catFilter else \
                    u'The planets of this type in your log, newest first. Select the type again to list every planet.'
                para(self.catList, note, color=COLOR_DIM, small=True, padBottom=6)
                # The region gets a column only when the list spans more than one, so the same name is
                # not written down every row.
                mixed = len(set(unicode(planet.get('region') or u'') for planet in shown)) > 1
                for planet in shown:
                    pc = PLANET_COLORS.get(planet.get('key'), (0.8, 0.8, 0.8))
                    row = Container(parent=self.catList, align=uiconst.TOTOP, height=40, state=uiconst.UI_NORMAL)
                    Fill(parent=Container(parent=row, align=uiconst.TOLEFT_NOPUSH, width=2, state=uiconst.UI_DISABLED),
                         align=uiconst.TOALL, padding=(0, 4, 0, 4), color=rgba(pc, 0.8), state=uiconst.UI_DISABLED)
                    over = Fill(parent=row, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.04), state=uiconst.UI_DISABLED)
                    over.Hide()
                    icon(row, planet.get('typeID'), 32, None, state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=10, top=4)
                    body(row, unicode(planet.get('name') or u''), size=13, bold=True, color=COLOR_TEXT, align=uiconst.TOPLEFT,
                         left=52, top=3)
                    # Type, orbit and features in columns, so no phrase repeats down the list.
                    names = [unicode(trait.get('name') or u'') for trait in planet.get('traits') or [] if trait.get('name')]
                    cells = Container(parent=row, align=uiconst.TOPLEFT, left=52, top=22, width=600, height=16,
                                      state=uiconst.UI_DISABLED)
                    columns(cells, [unicode(planet.get('typeName') or u''), u'%.2f AU' % float(planet.get('orbitAU') or 0.0),
                                    unicode(planet.get('region') or u'') if mixed else u'', u', '.join(names)],
                            [170, 80, 120 if mixed else 0])
                    survey = planet.get('survey') or {}
                    caption(row, u'%s units' % thousands(survey.get('units')),
                            color=COLOR_GOLD if survey.get('first') else faded(COLOR_COOL, 0.8), size=9, space=1,
                            align=uiconst.CENTERRIGHT, left=10)
                    target = planet.get('systemID')
                    row.OnClick = (lambda s: (lambda *args: self.Pick(s)))(target)
                    row.OnMouseEnter = (lambda o: (lambda *args: o.Show()))(over)
                    row.OnMouseExit = (lambda o: (lambda *args: o.Hide()))(over)
                    hint = u'Open %s in your log' % unicode(planet.get('system') or u'this system')
                    if survey.get('first'):
                        hint = u'First survey on record<br>' + hint
                    row.hint = hint
                if len(planets) > len(shown):
                    para(self.catList, u'%d more planets are in your log. Select a type to narrow the list.' % (len(planets) - len(shown)),
                         color=COLOR_DIM, small=True, padTop=4)

            # -------------------------------------------------- the page

            def PictureStrip(self, page):
                """Two galleries under the figures: the system's star, then what is in orbit, the
                planets in orbit order followed by the fields the pilot surveyed. A planet no survey
                probe has recorded is shown dimmed, and selecting any picture scrolls the page to its
                entry."""
                stars = page.get('stars') or [s for s in [page.get('star')] if s]
                planets = page.get('planets') or []
                fields = page.get('fields') or []
                off = uiconst.UI_DISABLED

                if stars:
                    cell = self.Gallery(u'Stars and Effects')
                    for index, star in enumerate(stars):
                        survey = star.get('survey')
                        mark = (COLOR_GOLD if survey.get('first') else faded(COLOR_COOL, 0.9)) if survey else None
                        hint = unicode(star.get('name') or u'')
                        hint += u', surveyed' if survey else u', not surveyed yet'
                        box = cell(u'Primary' if index == 0 else u'Companion', COLOR_TEXT if survey else COLOR_DIM, 'star', hint, mark)
                        icon(box, star.get('typeID'), 56, opacity=1.0 if survey else 0.4, state=off, align=uiconst.CENTERTOP, top=2)

                if not planets and not fields:
                    return
                cell = self.Gallery(u'In Orbit')
                for planet in planets:
                    index = int(planet.get('index') or 0)
                    survey = planet.get('survey')
                    mark = (COLOR_GOLD if survey.get('first') else faded(COLOR_COOL, 0.9)) if survey else None
                    hint = u'%s, %s' % (unicode(planet.get('name') or u''), unicode(planet.get('typeName') or u''))
                    hint += u', surveyed' if survey else u', not surveyed yet'
                    box = cell(unicode(planet.get('numeral') or roman(index)), COLOR_TEXT if survey else COLOR_DIM,
                               'planet:%d' % index, hint, mark)
                    icon(box, planet.get('typeID'), 56, opacity=1.0 if survey else 0.4, state=off, align=uiconst.CENTERTOP, top=2)
                for field in fields:
                    survey = field.get('survey')
                    mark = (COLOR_GOLD if survey.get('first') else faded(COLOR_COOL, 0.9)) if survey else None
                    box = cell(unicode(field.get('word') or u''), COLOR_TEXT, 'field:%s' % field.get('key'),
                               unicode(field.get('label') or u''), mark, width=124)
                    icon(box, LOOK_PICTURES.get(unicode(field.get('look') or u'')), 56, state=off, align=uiconst.CENTERTOP, top=2)

            def Gallery(self, title):
                """A panel of picture cells under a cap bar. The cells run on to further rows, so a
                system can show any number of planets. -> a function that adds one cell."""
                frame = ContainerAutoSize(parent=self.pageBody, align=uiconst.TOTOP, alignMode=uiconst.TOTOP,
                                          padding=(24, 12, 24, 0), state=uiconst.UI_PICKCHILDREN)
                Fill(parent=frame, align=uiconst.TOALL, color=COLOR_PANEL, state=uiconst.UI_DISABLED)
                bar = Container(parent=frame, align=uiconst.TOTOP, height=28, state=uiconst.UI_DISABLED)
                Fill(parent=bar, align=uiconst.TOALL, color=COLOR_PANEL, state=uiconst.UI_DISABLED)
                caption(bar, title, color=COLOR_TEXT, align=uiconst.CENTERLEFT, size=9, space=2, left=12)
                Fill(parent=bar, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                if FlowContainer is not None:
                    row = FlowContainer(parent=frame, align=uiconst.TOTOP, padding=(10, 10, 10, 6), contentSpacing=(0, 4),
                                        state=uiconst.UI_PICKCHILDREN)
                    cell_align = uiconst.NOALIGN
                else:
                    row = Container(parent=frame, align=uiconst.TOTOP, height=STRIP_H - 14, padding=(10, 10, 10, 6),
                                    state=uiconst.UI_PICKCHILDREN)
                    cell_align = uiconst.TOPLEFT
                fallback = {'left': 0, 'top': 0}

                def place(width):
                    """Where the next cell goes: the flow container lays cells out itself, and without
                    it they are set in rows of eight."""
                    if FlowContainer is not None:
                        return {}
                    if fallback['left'] + width > 8 * STRIP_CELL:
                        fallback['left'] = 0
                        fallback['top'] += STRIP_H - 10
                    spot = {'left': fallback['left'], 'top': fallback['top']}
                    fallback['left'] += width
                    return spot

                # The pictures themselves take no clicks, so a click anywhere in a cell reaches the cell.
                def cell(label, label_color, target, hint, mark=None, width=STRIP_CELL):
                    box = Container(parent=row, align=cell_align, width=width, height=STRIP_H - 14, state=uiconst.UI_NORMAL,
                                    **place(width))
                    over = Fill(parent=box, align=uiconst.TOALL, color=(1.0, 1.0, 1.0, 0.05), state=uiconst.UI_DISABLED)
                    over.Hide()
                    body(box, label, size=11, color=label_color, align=uiconst.CENTERTOP, top=64)
                    if mark is not None:
                        Fill(parent=box, align=uiconst.CENTERTOP, top=84, width=22, height=2, color=mark, state=uiconst.UI_DISABLED)
                    box.OnClick = lambda *args: self.ScrollTo(target)
                    box.OnMouseEnter = lambda *args: over.Show()
                    box.OnMouseExit = lambda *args: over.Hide()
                    box.hint = hint
                    if FlowContainer is None:
                        row.height = fallback['top'] + STRIP_H - 14
                    return box

                return cell

            def ScrollTo(self, key):
                """Scrolls the page so that the entry `key` (star, planet:<n>, field:<key>) sits at the top."""
                target = (self.anchors or {}).get(key)
                if target is None:
                    return False
                try:
                    _, top = target.GetAbsolutePosition()
                    _, base = self.pageBody.GetAbsolutePosition()
                    total = float(self.pageBody.GetAbsoluteSize()[1])
                    view = float(self.pageScroll.GetAbsoluteSize()[1])
                    if total > view:
                        self.pageScroll.ScrollToVertical(clamp((top - base - 12) / (total - view)))
                    return True
                except Exception:
                    log_exc('scroll to %s' % key)
                    return False

            def Section(self, title, color=None):
                """A section headed the way carbonui.control.section.Header heads one: a 2 px bar and an
                EveHeaderMedium title. The bar takes the section's colour (the star's, for one)."""
                box = ContainerAutoSize(parent=self.pageBody, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padding=(24, 18, 24, 0))
                head = Container(parent=box, align=uiconst.TOTOP, height=24, padBottom=8, state=uiconst.UI_DISABLED)
                Fill(parent=head, align=uiconst.TOLEFT, width=2, color=faded(color, 0.9) if color else (1.0, 1.0, 1.0, 0.75),
                     state=uiconst.UI_DISABLED)
                eve_label('EveHeaderMedium', 'EveLabelMedium')(parent=head, align=uiconst.CENTERLEFT, left=10, text=title,
                                                               color=COLOR_BRIGHT, state=uiconst.UI_DISABLED)
                return box

            def Survey(self, parent, survey):
                """A subject's survey as short columns (the day, the units, a first), then what the probe
                saw. An unsurveyed subject shows no line at all, since the dim picture strip says it
                already."""
                if not survey:
                    return
                col = COLOR_GOLD if survey.get('first') else faded(COLOR_COOL, 0.8)
                columns(parent, [u'Surveyed %s' % day(survey.get('at')), u'%s units' % thousands(survey.get('units')),
                                 u'First on record' if survey.get('first') else u''], [130, 90], col, padTop=4)
                if survey.get('observation'):
                    para(parent, unicode(survey.get('observation')), padTop=2)
                # Each trait under its own name, as Show Info lists attributes one per row.
                for trait in survey.get('traits') or []:
                    caption(Container(parent=parent, align=uiconst.TOTOP, height=16, padTop=6, state=uiconst.UI_DISABLED),
                            unicode(trait.get('name') or u''), color=faded(COLOR_WARM, 0.95), size=9, space=2)
                    if trait.get('reading'):
                        para(parent, unicode(trait.get('reading')), padTop=2)

            def BuildPage(self, page):
                self.pageBody.Flush()
                self.anchors = {}
                star = page.get('star') or {}
                star_col = star_rgb(star.get('look'))

                # The banner, washed in the star's colour, with the star itself on the right from the
                # sun pictures the Agency's cards use.
                banner = Container(parent=self.pageBody, align=uiconst.TOTOP, height=BANNER_H, state=uiconst.UI_DISABLED)
                sweep(banner, star_col, 0.34)
                sweep(banner, COLOR_COOL, 0.18, reverse=True)
                Fill(parent=banner, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE, state=uiconst.UI_DISABLED)
                Container(parent=banner, align=uiconst.TORIGHT, width=200, state=uiconst.UI_DISABLED)
                text = Container(parent=banner, align=uiconst.TOALL, padding=(26, 22, 8, 12), state=uiconst.UI_DISABLED)
                sun_picture(banner, star.get('look'), BANNER_H)
                caption(text, unicode(page.get('region') or u''), color=rgba(star_col, 1.0), align=uiconst.TOPLEFT, size=10, space=3)
                EveCaptionLarge(parent=text, align=uiconst.TOPLEFT, top=16, text=unicode(page.get('name') or u''),
                                color=COLOR_BRIGHT, state=uiconst.UI_DISABLED)
                # The record as a sentence, never a run of items split by slashes.
                record = u''
                if page.get('firstSeen'):
                    record = u'First surveyed on %s' % day(page.get('firstSeen'))
                    if page.get('completeSurvey'):
                        record += u', and fully surveyed on %s' % day((page.get('completeSurvey') or {}).get('at'))
                if record:
                    caption(text, record + u'.', color=faded(COLOR_TEXT, 0.75), align=uiconst.TOPLEFT, size=10, space=1, top=108)

                # The figures, which run on to a second row in a narrow window rather than off its edge.
                size = page.get('size') or {}
                if FlowContainer is not None:
                    strip = FlowContainer(parent=self.pageBody, align=uiconst.TOTOP, padding=(24, 14, 24, 0), contentSpacing=(0, 4),
                                          state=uiconst.UI_DISABLED)
                    figure_align = uiconst.NOALIGN
                else:
                    strip = Container(parent=self.pageBody, align=uiconst.TOTOP, height=66, padding=(24, 14, 24, 0),
                                      state=uiconst.UI_DISABLED)
                    figure_align = uiconst.TOLEFT
                figures = [(u'Security', u'%.1f' % float(page.get('security') or 0.0)),
                           (u'Planets', unicode(size.get('planets', 0))),
                           (u'Outer orbit', u'%.2f AU' % float(size.get('outerAU') or 0.0)),
                           (u'Surveys', unicode(len(page.get('surveyList') or [])))]
                for name, value in figures:
                    cell = Container(parent=strip, align=figure_align, width=150, height=52, state=uiconst.UI_DISABLED)
                    reading(cell, value, size=22)
                    caption(cell, name, align=uiconst.TOPLEFT, size=9, top=30)

                # The system at a glance: the star and every planet in orbit order, each bright once a
                # survey probe has recorded it, and each a way down to its entry.
                self.PictureStrip(page)

                # What the astrometric survey found.
                fix = page.get('fix')
                if fix:
                    section = self.Section(u'Astrometric Fix')
                    self.Survey(section, fix)

                # The star.
                if star:
                    section = self.Section(u'The Star', rgba(star_col, 1.0))
                    self.anchors['star'] = section
                    row = ContainerAutoSize(parent=section, align=uiconst.TOTOP, alignMode=uiconst.TOTOP)
                    icon(row, star.get('typeID'), 56, None, state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=0, top=0)
                    col = ContainerAutoSize(parent=row, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padLeft=70, minHeight=60)
                    body(Container(parent=col, align=uiconst.TOTOP, height=20, state=uiconst.UI_DISABLED),
                         unicode(star.get('name') or u''), size=14, bold=True)
                    columns(col, [unicode(star.get('look') or u'').capitalize(), km(star.get('radius'))], [130])
                    self.Survey(col, star.get('survey'))

                # The planets.
                planets = page.get('planets') or []
                if planets:
                    section = self.Section(u'Planets')
                for planet in planets:
                    pc = PLANET_COLORS.get(planet.get('look'), (0.8, 0.8, 0.8))
                    row = ContainerAutoSize(parent=section, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padBottom=12)
                    self.anchors['planet:%s' % planet.get('index')] = row
                    Fill(parent=Container(parent=row, align=uiconst.TOLEFT_NOPUSH, width=2, state=uiconst.UI_DISABLED),
                         align=uiconst.TOALL, color=rgba(pc, 0.8), state=uiconst.UI_DISABLED)
                    icon(row, planet.get('typeID'), 52, None, opacity=1.0 if planet.get('survey') else 0.4,
                         state=uiconst.UI_DISABLED, align=uiconst.TOPLEFT, left=10, top=0)
                    col = ContainerAutoSize(parent=row, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padLeft=74, minHeight=56)
                    body(Container(parent=col, align=uiconst.TOTOP, height=20, state=uiconst.UI_DISABLED),
                         unicode(planet.get('name') or u''), size=14, bold=True)
                    columns(col, [unicode(planet.get('typeName') or u''), u'%.2f AU' % float(planet.get('orbitAU') or 0.0),
                                  km(planet.get('radius'))], [170, 80])
                    self.Survey(col, planet.get('survey'))

                # The fields the pilot's probes have surveyed.
                fields = page.get('fields') or []
                if fields:
                    section = self.Section(u'Fields', COLOR_GOLD)
                for field in fields:
                    row = ContainerAutoSize(parent=section, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padBottom=12)
                    self.anchors['field:%s' % field.get('key')] = row
                    icon(row, LOOK_PICTURES.get(unicode(field.get('look') or u'')), 52, None, state=uiconst.UI_DISABLED,
                         align=uiconst.TOPLEFT, left=10, top=0)
                    col = ContainerAutoSize(parent=row, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padLeft=74, minHeight=56)
                    body(Container(parent=col, align=uiconst.TOTOP, height=20, state=uiconst.UI_DISABLED),
                         unicode(field.get('label') or u''), size=14, bold=True)
                    columns(col, [unicode(field.get('word') or u'')], [])
                    self.Survey(col, field.get('survey'))

                # The survey record, a table under one header row.
                surveys = page.get('surveyList') or []
                if surveys:
                    section = self.Section(u'Survey Record')
                    head = Container(parent=section, align=uiconst.TOTOP, height=18, state=uiconst.UI_DISABLED)
                    caption(head, u'Units', align=uiconst.CENTERRIGHT, size=9, space=2, left=110)
                    caption(head, u'Surveyed', align=uiconst.CENTERRIGHT, size=9, space=2)
                    for survey in surveys:
                        row = Container(parent=section, align=uiconst.TOTOP, height=20, state=uiconst.UI_DISABLED)
                        body(row, unicode(survey.get('name') or u''), size=12, color=COLOR_GOLD if survey.get('first') else COLOR_TEXT)
                        caption(row, thousands(survey.get('units')), align=uiconst.CENTERRIGHT, size=9, space=1, left=110)
                        caption(row, day(survey.get('at')), align=uiconst.CENTERRIGHT, size=9, space=1)
                    complete = page.get('completeSurvey')
                    if complete:
                        row = Container(parent=section, align=uiconst.TOTOP, height=20, state=uiconst.UI_DISABLED)
                        body(row, u'System fully surveyed', size=12, color=faded(COLOR_COOL, 1.0))
                        caption(row, thousands(complete.get('units')), align=uiconst.CENTERRIGHT, size=9, space=1, left=110)
                        caption(row, day(complete.get('at')), align=uiconst.CENTERRIGHT, size=9, space=1)
                Container(parent=self.pageBody, align=uiconst.TOTOP, height=30, state=uiconst.UI_DISABLED)
                self.ScrollTop()

            def OpenSystem(self, systemID, wait=False):
                self.wanted = systemID
                if wait:
                    self.Reload()
                else:
                    self.Refresh()


    def get_window():
        if UI_ERROR is not None:
            return None
        return StellarLogWindow.GetIfOpen(windowID=WINDOW_ID)


    def open_log():
        """Opens the Stellar Log on its main page, and waits until the page is drawn."""
        if UI_ERROR is not None:
            return describe()
        window = get_window()
        if window is None:
            StellarLogWindow.Open(windowID=WINDOW_ID, sync=True)
        else:
            window.view = 'main'
            window.Reload()
        return describe()


    def open_system(systemID):
        """Opens the Stellar Log on one system's page, and waits until the page is drawn."""
        if UI_ERROR is not None:
            return describe()
        window = get_window()
        if window is None:
            StellarLogWindow.Open(windowID=WINDOW_ID, systemID=int(systemID), sync=True)
        else:
            window.OpenSystem(int(systemID), wait=True)
        return describe()


    def open_catalogue():
        """Opens the Stellar Log on its catalogue, and waits until the page is drawn."""
        if UI_ERROR is not None:
            return describe()
        window = get_window()
        if window is None:
            StellarLogWindow.Open(windowID=WINDOW_ID, sync=True)
            window = get_window()
        if window is not None:
            window.ShowCatalogue(wait=True)
        return describe()


    def close_log():
        if UI_ERROR is None:
            StellarLogWindow.CloseIfOpen(windowID=WINDOW_ID)


    def toggle_log():
        if get_window() is not None:
            close_log()
        elif UI_ERROR is None:
            StellarLogWindow.Open(windowID=WINDOW_ID)


    # ------------------------------------------------------------------ Neocom button
    #
    # A fixed button on the Neocom, built the way the client builds its own fixed buttons: a
    # FixedButtonExtension registered with the neocom service hands the Neocom a BtnDataNode, and
    # NEOCOM_BUTTON_CLASSES_BY_ID picks the button class for its ID. The stock ButtonWindow runs a
    # registered command when its window is closed, and there is no command for this window, so our
    # button class opens the window itself and leaves the rest to the stock behaviour. A second
    # login unregisters the extension the last one registered before adding the new one.

    def install_neocom_button():
        from eve.client.script.ui.shared.neocom.neocom import fixedButtonExtension as fbe
        from eve.client.script.ui.shared.neocom.neocom.btnData.btnDataNode import BtnDataNode
        from eve.client.script.ui.shared.neocom.neocom import neocomButtonClasses, neocomConst
        from eve.client.script.ui.shared.neocom.neocom.buttons.buttonWindow import ButtonWindow

        class StellarLogButtonData(BtnDataNode):
            def __init__(self, parent):
                BtnDataNode.__init__(self, parent=parent, btnType=neocomConst.BTNTYPE_WINDOW,
                                     wndCls=StellarLogWindow, btnID=NEOCOM_BTN_ID, label=u'Stellar Log',
                                     iconPath=NEOCOM_ICON, isRemovable=False, isDraggable=False,
                                     analyticID='reverie_stellar_log')

            def RemoveChildWindow(self, wnd):
                # The client's own version removes a window button from its row once its last window
                # closes, which is wrong for a fixed one. This button stays and only goes dark.
                for child in list(self.children):
                    child.Remove()
                self.SetClosed()

        class StellarLogButton(ButtonWindow):
            def OnClickCommand(self):
                if get_window() is None:
                    toggle_log()
                    return
                try:
                    ButtonWindow.OnClickCommand(self)
                except Exception:
                    log_exc('neocom click')
                    toggle_log()

        try:
            signal = fbe.signals.Signal(signalName='on_visible_changed')
        except Exception:
            signal = fbe.signals.Signal()

        class StellarLogExtension(fbe.FixedButtonExtension):
            sort_priority = 1

            @property
            def is_visible(self):
                return True

            @property
            def on_visible_changed(self):
                return signal

            def create_button_data(self, parent):
                return StellarLogButtonData(parent)

        neocomButtonClasses.NEOCOM_BUTTON_CLASSES_BY_ID[NEOCOM_BTN_ID] = StellarLogButton
        neocom = builtin('sm').GetService('neocom')
        old = STATE.get('neocom')
        if old is not None:
            try:
                neocom.UnregisterFixedButtonExtension(old)
            except Exception:
                log_exc('neocom unregister')
        extension = StellarLogExtension()
        neocom.RegisterFixedButtonExtension(extension)
        STATE['neocom'] = extension
        # Registering only adds to the service's list. A Neocom that is already on screen keeps its
        # old row of buttons until it is rebuilt.
        try:
            if getattr(neocom, 'fixedButtonDataRoot', None) is not None:
                neocom._ReconstructFixedButtonDataRoot()
        except Exception:
            log_exc('neocom rebuild')


    # ------------------------------------------------------------------ test hooks

    def describe():
        """What the window shows, for the client agent."""
        window = get_window()
        out = {
            'installed': sorted(STATE.get('installed') or []),
            'uiError': UI_ERROR,
            'window': None,
        }
        if window is None:
            return out
        data = window.data or {}
        shown = {
            'view': window.view,
            'systemID': window.chosen,
            'reportID': window.reportID,
            'reportCount': window.countLabel.text,
            'reports': [{'id': entry.get('id'), 'time': entry.get('time'), 'title': entry.get('title'),
                         'system': entry.get('system')} for entry in window.reportEntries],
            'pilot': data.get('pilot'),
            'totals': data.get('totals'),
            'systems': [{'systemID': row.get('systemID'), 'name': row.get('name'), 'region': row.get('region'),
                         'security': row.get('security'), 'surveys': row.get('surveys'),
                         'firstOnRecord': row.get('firstOnRecord'), 'fullySurveyed': row.get('fullySurveyed')}
                        for row in data.get('systems') or []],
            'anchors': sorted(window.anchors.keys()),
        }
        if window.view == 'system' and window.page:
            page = window.page
            shown['page'] = {
                'systemID': page.get('systemID'), 'name': page.get('name'), 'region': page.get('region'),
                'star': {'name': (page.get('star') or {}).get('name'), 'look': (page.get('star') or {}).get('look'),
                         'surveyed': bool((page.get('star') or {}).get('survey'))},
                'planets': [{'name': planet.get('name'), 'typeName': planet.get('typeName'), 'surveyed': bool(planet.get('survey')),
                             'traits': [trait.get('name') for trait in (planet.get('survey') or {}).get('traits') or []]}
                            for planet in page.get('planets') or []],
                'fields': [{'key': field.get('key'), 'label': field.get('label'), 'word': field.get('word')}
                           for field in page.get('fields') or []],
                'fix': bool(page.get('fix')),
                'surveys': [{'name': survey.get('name'), 'units': survey.get('units'), 'first': survey.get('first')}
                            for survey in page.get('surveyList') or []],
                'completeSurvey': page.get('completeSurvey'),
            }
        if window.view == 'report' and window.report:
            report = window.report
            shown['report'] = {'id': report.get('id'), 'title': report.get('title'), 'system': report.get('system'),
                               'status': report.get('status'), 'body': report.get('body'), 'rewards': report.get('rewards'),
                               'error': report.get('error')}
        if window.view == 'catalogue' and window.catalogue:
            catalogue = window.catalogue
            shown['catalogue'] = {
                'totals': catalogue.get('totals'),
                'filter': window.catFilter,
                'types': [{'key': card.get('key'), 'name': card.get('name'), 'count': card.get('count')}
                          for card in catalogue.get('types') or []],
                'stars': [{'look': star.get('look'), 'count': star.get('primary')} for star in catalogue.get('stars') or []],
                'traits': [{'key': trait.get('key'), 'name': trait.get('name'), 'count': trait.get('count')}
                           for trait in catalogue.get('traits') or []],
                'fields': [{'key': field.get('key'), 'name': field.get('name'), 'count': field.get('count')}
                           for field in catalogue.get('fields') or []],
                'systemFeatures': [{'key': feature.get('key'), 'name': feature.get('name'), 'count': feature.get('count')}
                                   for feature in catalogue.get('systemFeatures') or []],
                'planets': [planet.get('name') for planet in (catalogue.get('planets') or [])
                            if not window.catFilter or planet.get('key') == window.catFilter][:200],
            }
        out['window'] = shown
        return out


    def press(control, **kw):
        """Does what a click would, and waits for the page: open, close, main, catalogue, refresh,
        system (systemID=...), report (id=...), type (key=..., a planet type card of the catalogue),
        scroll (target='star', 'planet:<n>' or 'field:<key>', a picture of a system's page)."""
        if control == 'open':
            return open_log()
        if control == 'close':
            close_log()
            return describe()
        if control == 'system':
            return open_system(kw.get('systemID'))
        if control == 'catalogue':
            return open_catalogue()
        window = get_window()
        if window is None:
            raise ValueError('the Stellar Log is not open')
        if control == 'main':
            window.ShowMain()
        elif control == 'refresh':
            window.Reload()
        elif control == 'report':
            window.ShowReport(kw.get('id'), wait=True)
        elif control == 'type':
            if window.view != 'catalogue':
                window.ShowCatalogue(wait=True)
            window.FilterPlanets(kw.get('key'))
        elif control == 'scroll':
            out = describe()
            out['scrolled'] = window.ScrollTo(kw.get('target'))
            return out
        else:
            raise ValueError('unknown control %r' % (control,))
        return describe()


    STATE['hooks'] = {'describe': describe, 'open': open_log, 'open_system': open_system,
                      'open_catalogue': open_catalogue, 'press': press}


    # ------------------------------------------------------------------ install

    def install():
        """Adds the Neocom button once the client can take it (login scripts run before character
        selection). A newer login stops an older login's attempts."""
        generation = STATE.get('generation', 0) + 1
        STATE['generation'] = generation
        STATE['installed'] = set()
        if UI_ERROR is not None:
            return
        # A window left by an earlier login holds the old classes.
        try:
            Window.CloseIfOpen(windowID=WINDOW_ID)
        except Exception:
            pass

        def attempt():
            import blue
            for tries in range(120):
                if STATE.get('generation') != generation:
                    return
                sm = builtin('sm')
                try:
                    if sm is not None and sm.IsServiceRunning('neocom'):
                        install_neocom_button()
                        STATE['installed'].add('neocom')
                        log('installed: neocom')
                        return
                except Exception:
                    if tries in (0, 119):
                        log_exc('neocom (try %d)' % (tries + 1))
                blue.pyos.synchro.SleepWallclock(2000)

        import uthread
        uthread.new(attempt)


    try:
        install()
    except Exception:
        log_exc('install')


try:
    _reverie_stellar_log()
except Exception:
    import logging as _reverie_logging
    _reverie_logging.getLogger('reverie.exploration.stellar').exception('stellar log')
