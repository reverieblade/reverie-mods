# -*- coding: utf-8 -*-
# Reverie's Exploration, the client's half (Python 2.7), ported from Scarlet's
# tools/ClientMods/ingame/evejs_surveylog.py. The server sends this at login through Reverie's
# login scripts, after a preamble that sets REVERIE_DATA (this mod's clientData from defs/layer.js):
#
#   REVERIE_DATA  {probeTypes: [first, last], dataTypes: [...], launcherTypes: [...], greenIcons: bool}
#
# What it adds:
#   Survey Log     a window from the Neocom: every report the pilot's survey probes have sent
#                  back, newest first, with the full report beside the list. The button blinks
#                  when a report comes in while the window is closed.
#   probe window   CCP's Moon Analysis window tracks our probes in flight, since they are survey
#                  probes. While the probes in it are ours it reads Survey Analysis, names what
#                  each probe will survey as its destination, and points to the Survey Log.
#   overview       objects the pilot has already surveyed are drawn in green.
#
# The server is asked through calls on dynamicItemService that answer in JSON
# (ReverieExplorationLog, ReverieExplorationReport, ReverieExplorationProbe,
# ReverieExplorationSurveyed) and pushes OnReverieExploration after each survey.
#
# Styling follows the client's own windows: EVE label classes, colours from carbonui.TextColor and
# the theme. Each patch keeps the client's original in the script's state and wraps that, so a
# second login never stacks. Errors go to the client log under "reverie.exploration" and never
# reach the player.
import sys
import json
import logging
import traceback

_log = logging.getLogger('reverie.exploration')

try:
    _DATA = REVERIE_DATA
except NameError:
    _DATA = {}

STATE = getattr(sys, '_reverie_exploration', None)
if STATE is None:
    STATE = {}
    sys._reverie_exploration = STATE

WINDOW_ID = 'ReverieSurveyLog'
NEOCOM_BTN_ID = 'reverieSurveyLog'
WINDOW_ICON = 'res:/UI/Texture/WindowIcons/journal.png'
LIST_WIDTH = 300
GREEN_ICONS = _DATA.get('greenIcons') is not False
try:
    PROBE_MIN, PROBE_MAX = [int(value) for value in (_DATA.get('probeTypes') or [0, -1])[:2]]
except Exception:
    PROBE_MIN, PROBE_MAX = 0, -1

_warned = set()


def log(message):
    try:
        _log.info(message)
    except Exception:
        pass


def log_once(key, where):
    if key in _warned:
        return
    _warned.add(key)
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


def system_id():
    try:
        return int(getattr(builtin('session'), 'solarsystemid2', 0) or 0)
    except Exception:
        return 0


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


def _theme_color(name):
    from eve.client.script.ui import eveThemeColor
    return getattr(eveThemeColor, name)


def _eve_color(name):
    from eve.client.script.ui import eveColor
    return getattr(eveColor, name)


COLOR_BRIGHT = eve_rgba(lambda: _text_color('HIGHLIGHT'), (1.0, 1.0, 1.0, 0.9))
COLOR_DIM = eve_rgba(lambda: _text_color('SECONDARY'), (1.0, 1.0, 1.0, 0.5))
COLOR_ACCENT = eve_rgba(lambda: _theme_color('THEME_ACCENT'), (0.345, 0.655, 0.749, 1.0))
COLOR_GOLD = eve_rgba(lambda: _eve_color('SAND_YELLOW'), (1.0, 0.722, 0.271, 1.0))
COLOR_GREEN = eve_rgba(lambda: _eve_color('SUCCESS_GREEN'), (0.345, 0.749, 0.416, 1.0))
COLOR_LINE = (1.0, 1.0, 1.0, 0.10)


def markup(rgba):
    r, g, b = rgba[:3]
    return '0xff%02x%02x%02x' % (int(r * 255), int(g * 255), int(b * 255))


UI_ERROR = None
try:
    from carbonui import uiconst
    from carbonui.primitives.container import Container
    from carbonui.primitives.fill import Fill
    from carbonui.control.window import Window
    from carbonui.control.button import Button
    from carbonui.control.scrollContainer import ScrollContainer
    from carbonui.primitives.containerAutoSize import ContainerAutoSize
    from eve.client.script.ui.control import eveLabel
    from eve.client.script.ui.control import eveScroll
    from eve.client.script.ui.control.entries.generic import Generic
    from eve.client.script.ui.control.entries.util import GetFromClass
except Exception:
    UI_ERROR = traceback.format_exc()
    log('ui unavailable:\n' + UI_ERROR)

ItemIcon = None
try:
    from eve.client.script.ui.control.itemIcon import ItemIcon
except Exception:
    log('item icons unavailable:\n' + traceback.format_exc())


def eve_label(name, fallback):
    """An EVE label class by name, or the nearest one this client has."""
    try:
        return getattr(eveLabel, name)
    except Exception:
        return getattr(eveLabel, fallback)


# A report's picture: the subject's own type, or for a field the picture of what it holds.
LOOK_PICTURES = {'rock': 1230, 'ice': 16264, 'gas': 25268}


def type_icon(parent, typeID, size, hint=None, **layout):
    if ItemIcon is None or not typeID:
        return None
    try:
        made = ItemIcon(parent=parent, typeID=int(typeID), width=size, height=size,
                        state=uiconst.UI_NORMAL if hint else uiconst.UI_DISABLED, **layout)
        if hint:
            made.hint = hint
        return made
    except Exception:
        pass
    for attempt in (lambda: {'typeID': int(typeID)}, lambda: {'icon': __import__('evetypes').GetIconID(int(typeID))}):
        try:
            from eve.client.script.ui.control.eveIcon import Icon
            made = Icon(parent=parent, size=size, width=size, height=size, ignoreSize=True,
                        state=uiconst.UI_NORMAL if hint else uiconst.UI_DISABLED, **dict(layout, **attempt()))
            if hint:
                made.hint = hint
            return made
        except Exception:
            continue
    return None


def report_picture(parent, picture, look, size, **layout):
    if picture:
        return type_icon(parent, picture, size, **layout)
    if LOOK_PICTURES.get(unicode(look or u'')):
        return type_icon(parent, LOOK_PICTURES[unicode(look)], size, **layout)
    return None


def thousands(value):
    try:
        return u'{:,}'.format(int(round(float(value))))
    except Exception:
        return unicode(value)


EMPTY_TEXT = (u'Your survey log is empty. The reports your survey probes send back are kept here, '
              u'with the newest at the top.')


# ------------------------------------------------------------------ the window

if UI_ERROR is None:
    TitleLabel = eve_label('EveCaptionSmall', 'EveLabelLarge')
    MetaLabel = eve_label('EveLabelSmall', 'EveLabelMedium')
    StatusLabel = eve_label('EveLabelMediumBold', 'EveLabelMedium')
    BodyLabel = eve_label('EveLabelMedium', 'EveLabelSmall')
    HeadLabel = eve_label('EveHeaderSmall', 'EveLabelSmall')

    class SurveyLogWindow(Window):
        default_windowID = WINDOW_ID
        default_name = WINDOW_ID
        default_caption = u'Survey Log'
        default_iconNum = WINDOW_ICON
        default_width = 860
        default_height = 560
        default_minSize = (600, 360)
        default_isStackable = False

        def ApplyAttributes(self, attributes):
            super(SurveyLogWindow, self).ApplyAttributes(attributes)
            self.reportID = None
            self.rows = []
            try:
                self.SetMinSize(self.default_minSize)
            except Exception:
                pass
            try:
                self.Layout()
                rows = self.FillList()
                wanted = attributes.get('reportID') or (rows[0].get('id') if rows else None)
                if wanted:
                    self.ShowReport(wanted)
                else:
                    self.ShowEmpty()
            except Exception:
                log_once('window', 'SurveyLogWindow.ApplyAttributes')

        def Layout(self):
            left = Container(parent=self.content, align=uiconst.TOLEFT, width=LIST_WIDTH, padRight=10)
            bar = Container(parent=left, align=uiconst.TOTOP, height=28, padBottom=4)
            Button(parent=bar, label=u'Refresh', func=self.OnRefresh, align=uiconst.TOLEFT)
            self.listScroll = eveScroll.Scroll(parent=left, align=uiconst.TOALL)
            self.listScroll.multiSelect = False
            Fill(parent=self.content, align=uiconst.TOLEFT, width=1, padRight=10, color=COLOR_LINE)

            right = Container(parent=self.content, align=uiconst.TOALL)
            # Tall enough for a "Recorded by" line that wraps onto a second line.
            header = Container(parent=right, align=uiconst.TOTOP, height=82, padBottom=8)
            Fill(parent=header, align=uiconst.TOLEFT, width=2, padRight=10, color=COLOR_ACCENT)
            # The subject's picture beside the title, as Show Info heads a type with its own.
            self.pictureBox = Container(parent=header, align=uiconst.TOLEFT, width=0)
            text = Container(parent=header, align=uiconst.TOALL)
            self.titleLabel = TitleLabel(parent=text, align=uiconst.TOTOP, text=u'', color=COLOR_BRIGHT, padBottom=2)
            self.metaLabel = MetaLabel(parent=text, align=uiconst.TOTOP, text=u'', color=COLOR_DIM, padBottom=4)
            self.statusLabel = StatusLabel(parent=text, align=uiconst.TOTOP, text=u'')
            Fill(parent=right, align=uiconst.TOTOP, height=1, padBottom=8, color=COLOR_LINE)
            self.bodyScroll = ScrollContainer(parent=right, align=uiconst.TOALL)
            self.bodyLabel = BodyLabel(parent=self.bodyScroll, align=uiconst.TOTOP, text=u'', state=uiconst.UI_NORMAL, padRight=8)
            # What the survey paid, built afresh for each report.
            self.extraBox = ContainerAutoSize(parent=self.bodyScroll, align=uiconst.TOTOP, alignMode=uiconst.TOTOP, padRight=8)

        def SetPicture(self, picture, look):
            self.pictureBox.Flush()
            made = report_picture(self.pictureBox, picture, look, 56, align=uiconst.TOPLEFT, left=0, top=2)
            self.pictureBox.width = 68 if made is not None else 0

        def BuildRewards(self, report):
            """The rewards the way a mission sets out its rewards: a label, then the item and count."""
            box = self.extraBox
            box.Flush()
            rewards = report.get('rewards') or []
            if rewards:
                head = Container(parent=box, align=uiconst.TOTOP, height=24, padTop=12)
                HeadLabel(parent=head, align=uiconst.CENTERLEFT, text=u'Rewards', color=COLOR_BRIGHT)
                Fill(parent=head, align=uiconst.TOBOTTOM_NOPUSH, height=1, color=COLOR_LINE)
                for reward in rewards:
                    if reward.get('label') and reward.get('label') != u'Survey':
                        HeadLabel(parent=Container(parent=box, align=uiconst.TOTOP, height=18, padTop=8),
                                  align=uiconst.TOPLEFT, text=unicode(reward.get('label')), color=COLOR_GOLD)
                    line = Container(parent=box, align=uiconst.TOTOP, height=36, padTop=4)
                    type_icon(line, reward.get('typeID'), 32, unicode(reward.get('name') or u''), align=uiconst.CENTERLEFT, left=0)
                    BodyLabel(parent=line, align=uiconst.CENTERLEFT, left=42,
                              text=u'%s x %s' % (thousands(reward.get('quantity')), unicode(reward.get('name') or u'')))
            Container(parent=box, align=uiconst.TOTOP, height=16)

        def FillList(self):
            rows = []
            try:
                data = remote('ReverieExplorationLog')
                rows = data.get('entries') or []
                STATE['seen'] = data.get('newest') or ''
            except Exception:
                log_once('list', 'survey list')
                self.statusLabel.SetText(u'The survey log cannot reach the server right now.')
            self.rows = rows
            nodes = []
            for row in rows:
                nodes.append(GetFromClass(Generic, {
                    'label': u'<color=%s>%s</color>  %s' % (markup(COLOR_ACCENT), (row.get('time') or u'')[11:16], row.get('title') or u''),
                    'hint': row.get('system') or u'',
                    'reportID': row.get('id'),
                    'OnClick': self.OnListClicked,
                    'selected': row.get('id') == self.reportID,
                }))
            self.listScroll.Load(contentList=nodes, keepPosition=True)
            return rows

        def OnListClicked(self, entry):
            try:
                self.ShowReport(entry.sr.node.reportID)
            except Exception:
                log_once('click', 'OnListClicked')

        def OnRefresh(self, *args):
            rows = self.FillList()
            if self.reportID:
                self.ShowReport(self.reportID)
            elif rows:
                self.ShowReport(rows[0].get('id'))

        def ShowEmpty(self):
            self.reportID = None
            self.titleLabel.SetText(u'Survey Log')
            self.metaLabel.SetText(u'')
            self.statusLabel.SetText(u'')
            self.bodyLabel.SetText(EMPTY_TEXT)
            self.SetPicture(0, u'')
            self.extraBox.Flush()

        def ShowReport(self, reportID):
            self.reportID = reportID
            try:
                report = remote('ReverieExplorationReport', unicode(reportID))
            except Exception:
                log_once('report', 'survey report')
                report = {'error': u'The report could not be read from the server.'}
            if report.get('error') or report.get('ok') is False:
                self.titleLabel.SetText(u'Report unavailable')
                self.metaLabel.SetText(u'')
                self.statusLabel.SetText(u'')
                self.bodyLabel.SetText(u'%s' % (report.get('error') or report.get('message') or u''))
                self.SetPicture(0, u'')
                self.extraBox.Flush()
                return
            self.report = report
            self.titleLabel.SetText(report.get('title') or u'')
            source = report.get('source') or u''
            meta = u'Recorded by %s' % source if source else u'Recorded'
            if report.get('system'):
                meta += u' in %s' % report.get('system')
            if report.get('time'):
                meta += u' at %s EVE' % report.get('time')
            self.metaLabel.SetText(meta)
            status = report.get('status') or u''
            self.statusLabel.SetText(u'<color=%s>%s</color>' % (markup(COLOR_ACCENT), status) if status else u'')
            paragraphs = [part for part in (report.get('body') or []) if part]
            # A reward's own item is not linked a second time under the rewards.
            paid = set(u'showinfo:%s' % reward.get('typeID') for reward in (report.get('rewards') or []) if reward.get('typeID'))
            links = [u'<a href=%s>%s</a>' % (link.get('href'), link.get('text') or link.get('href'))
                     for link in (report.get('links') or []) if link.get('href') and unicode(link.get('href')) not in paid]
            text = u'<br><br>'.join(paragraphs)
            if links:
                text += u'<br><br>' + u'<br>'.join(links)
            self.bodyLabel.SetText(text)
            try:
                self.SetPicture(report.get('picture'), report.get('look'))
                self.BuildRewards(report)
            except Exception:
                log_once('extras', 'report extras')
            try:
                self.bodyScroll.ScrollToVertical(0)
            except Exception:
                pass
            # The list's highlight follows the report on show.
            try:
                for node in self.listScroll.GetNodes():
                    node.selected = getattr(node, 'reportID', None) == reportID
                self.listScroll.ReloadNodes()
            except Exception:
                pass


def open_log(reportID=None):
    if UI_ERROR is not None:
        return
    window = SurveyLogWindow.GetIfOpen(windowID=WINDOW_ID)
    if window is not None:
        rows = window.FillList()
        wanted = reportID or window.reportID or (rows[0].get('id') if rows else None)
        if wanted:
            window.ShowReport(wanted)
        return
    SurveyLogWindow.Open(windowID=WINDOW_ID, reportID=reportID)


def close_log():
    if UI_ERROR is None:
        SurveyLogWindow.CloseIfOpen(windowID=WINDOW_ID)


# ------------------------------------------------------------------ Neocom button and its blink

def blink_button():
    """Blinks the Neocom button the way the client blinks one for new mail."""
    try:
        neocom = builtin('sm').GetService('neocom')
    except Exception:
        return False
    for attempt in ('Blink', 'BlinkOn'):
        method = getattr(neocom, attempt, None)
        if method is None:
            continue
        try:
            method(NEOCOM_BTN_ID)
            return attempt
        except Exception:
            continue
    try:
        node = neocom.GetBtnData(NEOCOM_BTN_ID)
        if node is not None:
            node.SetBlinkingOn()
            return 'SetBlinkingOn'
    except Exception:
        pass
    return False


def install_neocom_button():
    from eve.client.script.ui.shared.neocom.neocom import fixedButtonExtension as fbe
    from eve.client.script.ui.shared.neocom.neocom.btnData.btnDataNode import BtnDataNode
    from eve.client.script.ui.shared.neocom.neocom import neocomButtonClasses, neocomConst
    from eve.client.script.ui.shared.neocom.neocom.buttons.buttonWindow import ButtonWindow

    class SurveyLogButtonData(BtnDataNode):
        def __init__(self, parent):
            BtnDataNode.__init__(self, parent=parent, btnType=neocomConst.BTNTYPE_WINDOW, wndCls=SurveyLogWindow,
                                 btnID=NEOCOM_BTN_ID, label=u'Survey Log', iconPath=WINDOW_ICON,
                                 isRemovable=False, isDraggable=False, analyticID='reverie_survey_log')

        def RemoveChildWindow(self, wnd):
            # The client's own version removes a window button from its row once its last window
            # closes, which is wrong for a fixed one. This button stays and only goes dark.
            for child in list(self.children):
                child.Remove()
            self.SetClosed()

    class SurveyLogButton(ButtonWindow):
        def OnClickCommand(self):
            if SurveyLogWindow.GetIfOpen(windowID=WINDOW_ID) is None:
                open_log()
                return
            try:
                ButtonWindow.OnClickCommand(self)
            except Exception:
                log_once('neocom click', 'neocom click')
                close_log()

    try:
        signal = fbe.signals.Signal(signalName='on_visible_changed')
    except Exception:
        signal = fbe.signals.Signal()

    class SurveyLogExtension(fbe.FixedButtonExtension):
        sort_priority = 2

        @property
        def is_visible(self):
            return True

        @property
        def on_visible_changed(self):
            return signal

        def create_button_data(self, parent):
            return SurveyLogButtonData(parent)

    neocomButtonClasses.NEOCOM_BUTTON_CLASSES_BY_ID[NEOCOM_BTN_ID] = SurveyLogButton
    neocom = builtin('sm').GetService('neocom')
    old = STATE.get('neocom')
    if old is not None:
        try:
            neocom.UnregisterFixedButtonExtension(old)
        except Exception:
            log_once('neocom unregister', 'neocom unregister')
    extension = SurveyLogExtension()
    neocom.RegisterFixedButtonExtension(extension)
    STATE['neocom'] = extension
    try:
        if getattr(neocom, 'fixedButtonDataRoot', None) is not None:
            neocom._ReconstructFixedButtonDataRoot()
    except Exception:
        log_once('neocom rebuild', 'neocom rebuild')


# ------------------------------------------------------------------ green overview icons

STATE.setdefault('surveyed', set())
STATE.setdefault('surveyedSystem', 0)
OVERVIEW_MODULES = ('eve.client.script.ui.inflight.overview.overviewScrollEntry',
                    'eve.client.script.ui.inflight.overview.overviewNodeUtil',
                    'eve.client.script.ui.inflight.overview.overviewWindow')


def is_surveyed(item_id):
    try:
        return int(item_id) in STATE['surveyed']
    except Exception:
        return False


def _green(result):
    """The client's answer with the colour swapped for green; a sort value or hint beside it stays."""
    green = COLOR_GREEN[:3]
    if isinstance(result, (tuple, list)) and result and isinstance(result[0], (tuple, list)):
        return type(result)([green] + list(result[1:]))
    if isinstance(result, (tuple, list)) and result and all(isinstance(part, (int, float)) for part in result):
        return green
    if result is None:
        return green
    return result


def install_green_icons():
    originals = STATE.setdefault('iconColorOriginals', {})
    patched = 0
    for name in OVERVIEW_MODULES:
        module = sys.modules.get(name)
        if module is None:
            try:
                module = __import__(name, fromlist=['*'])
            except Exception:
                continue
        current = getattr(module, 'GetIconColor', None)
        if current is None:
            continue
        if name not in originals:
            originals[name] = current

        def make(original):
            def GetIconColor(slimItem, *args, **kwargs):
                result = original(slimItem, *args, **kwargs)
                try:
                    if GREEN_ICONS and is_surveyed(getattr(slimItem, 'itemID', 0)):
                        return _green(result)
                except Exception:
                    log_once('icon colour', 'icon colour')
                return result
            return GetIconColor

        module.GetIconColor = make(originals[name])
        patched += 1
    if not patched:
        raise RuntimeError('no overview module has GetIconColor')
    return patched


def reload_overviews():
    try:
        from carbonui.uicore import uicore
        windows = uicore.registry.GetWindows()
    except Exception:
        log_once('overview windows', 'overview windows')
        return 0
    count = 0
    for window in list(windows or []):
        try:
            if 'overview' in type(window).__name__.lower() and hasattr(window, 'FullReload'):
                window.FullReload()
                count += 1
        except Exception:
            log_once('overview reload', 'overview reload')
    return count


def set_surveyed(system, item_ids):
    fresh = set()
    for value in item_ids or []:
        try:
            fresh.add(int(value))
        except Exception:
            pass
    changed = fresh != STATE['surveyed'] or int(system or 0) != STATE['surveyedSystem']
    STATE['surveyed'] = fresh
    STATE['surveyedSystem'] = int(system or 0)
    if changed and GREEN_ICONS:
        reload_overviews()


def fetch_surveyed():
    if not system_id():
        set_surveyed(0, [])
        return
    try:
        answer = remote('ReverieExplorationSurveyed')
        set_surveyed(answer.get('systemID') or system_id(), answer.get('surveyed') or [])
    except Exception:
        log_once('surveyed', 'surveyed objects')


def fetch_surveyed_soon():
    import uthread
    uthread.new(fetch_surveyed)


# ------------------------------------------------------------------ the stock survey probe window

# Our probes are group 492 charges, so the server tells the client's moon scan service about them
# and CCP's Moon Analysis window tracks their flight. That window is written for moons: its
# caption, its hint, a destination found by casting a ray for a moon, and a Moon Product list our
# probes never fill. While the probes in it are ours, the window takes the survey's words instead.
# Stock probes keep the stock window.

PROBE_CAPTION = u'Survey Analysis'
PROBE_HINT = (u'Survey probes survey what lies along the direction your ship is facing when they are launched, '
              u'and each kind of probe surveys a different subject. The report of every survey goes to your '
              u'Survey Log, and the survey data it records goes to your ship\'s Data Storage.')
PROBE_PANE_TEXT = u'The reports of your survey probes are kept in your Survey Log.'
NO_PROBES_MOON_ENDING = u', to be able to scan moons'
NO_PROBES_ENDING = u' to scan moons or to survey planets, stars, asteroid belts, ice fields and gas clouds.'


def is_our_probe(typeID):
    try:
        return PROBE_MIN <= int(typeID or 0) <= PROBE_MAX
    except Exception:
        return False


def _unknown_destination():
    try:
        from localization import GetByLabel
        return GetByLabel('UI/Inflight/Scanner/ProbeDestinationUnknown')
    except Exception:
        return u'Unknown'


def probe_destination(probeID):
    """The subject one of our probes will survey, as the server reckons it; fetched once per probe
    in the background, Unknown until it comes (and when nothing lies within reach)."""
    cache = STATE.setdefault('destinations', {})
    if probeID in cache:
        return cache[probeID] or _unknown_destination()
    cache[probeID] = None
    if len(cache) > 200:
        for key in list(cache.keys())[:100]:
            if key != probeID:
                cache.pop(key, None)

    def fetch():
        try:
            cache[probeID] = remote('ReverieExplorationProbe', int(probeID)).get('destination') or None
        except Exception:
            log_once('destination', 'probe destination')
    import uthread
    uthread.new(fetch)
    return _unknown_destination()


def _window_is_ours(window):
    try:
        svc = window.moonScanSvc
        if any(is_our_probe(getattr(probe, 'typeID', 0)) for probe in svc.GetProbeData().itervalues()):
            return True
        return is_our_probe(svc.GetActiveProbeTypeID())
    except Exception:
        return False


def _apply_survey_words(window):
    ours = _window_is_ours(window)
    try:
        if not hasattr(window, '_reverieStockCaption'):
            window._reverieStockCaption = window.GetCaption()
        window.SetCaption(PROBE_CAPTION if ours else window._reverieStockCaption)
    except Exception:
        log_once('probe caption', 'probe window caption')
    try:
        for child in window.headerContainer.children:
            if getattr(child, 'name', '') == 'infoIcon':
                if not hasattr(window, '_reverieStockHint'):
                    window._reverieStockHint = child.hint
                child.hint = PROBE_HINT if ours else window._reverieStockHint
    except Exception:
        log_once('probe hint', 'probe window hint')
    try:
        view = window.sr.moonscanner
        scans = window.moonScanSvc.GetScans()
        pane_wanted = ours and not scans
        pane = getattr(window, '_reverieSurveyPane', None)
        if pane_wanted and (pane is None or pane.destroyed):
            pane = Container(name='reverieSurveyPane', parent=window.sr.main, align=uiconst.TOALL, padding=(8, 8, 8, 8))
            eveLabel.EveLabelMedium(parent=pane, align=uiconst.TOTOP, text=PROBE_PANE_TEXT)
            row = Container(parent=pane, align=uiconst.TOTOP, height=28, padTop=8)
            Button(parent=row, label=u'Open Survey Log', func=lambda *args: open_log(), align=uiconst.TOLEFT)
            window._reverieSurveyPane = pane
        if pane is not None and not pane.destroyed:
            pane.display = bool(pane_wanted)
        view.display = not pane_wanted
    except Exception:
        log_once('probe pane', 'probe window pane')


def install_probe_window():
    import eve.client.script.ui.inflight.scannerFiles.moonScanner as scanner
    import eve.client.script.parklife.moonscan as service
    originals = STATE.setdefault('moonscanOriginals', {})

    def keep(owner, name):
        key = '%s.%s' % (getattr(owner, '__name__', owner), name)
        if key not in originals:
            originals[key] = owner.__dict__[name] if isinstance(owner, type) else getattr(owner, name)
        return originals[key]

    window_cls = scanner.MoonScanner
    entry_cls = scanner.MoonProbeItemEntry
    svc_cls = service.MoonScanSvc
    stock_update = keep(window_cls, 'UpdateInfo')
    stock_load = keep(entry_cls, 'Load')
    stock_time = keep(entry_cls, 'UpdateTime')
    stock_find = keep(svc_cls, 'FindMoonForProbe')
    stock_no_probes = keep(scanner, 'GetNoProbesTooltipText')

    def UpdateInfo(self, *args, **kwargs):
        result = stock_update(self, *args, **kwargs)
        _apply_survey_words(self)
        return result

    def probe_id_of(entry):
        # The stock list rows carry no probe ID, so the row is matched to its probe by type and expiry.
        node = entry.sr.node
        if getattr(node, 'reverieProbeID', None):
            return node.reverieProbeID
        probe_id = getattr(entry, 'itemID', None)
        if not probe_id:
            for probe in builtin('sm').GetService('moonScan').GetProbeData().itervalues():
                if probe.typeID == node.typeID and probe.expiry == node.expiry:
                    probe_id = probe.probeID
                    break
        node.reverieProbeID = probe_id
        return probe_id

    def set_destination(entry):
        try:
            if is_our_probe(entry.typeID):
                probe_id = probe_id_of(entry)
                text = probe_destination(probe_id) if probe_id else _unknown_destination()
                if entry.destinationLabel.text != text:
                    entry.destinationLabel.text = text
                entry.sr.node.destinationText = text
        except Exception:
            log_once('destination label', 'probe destination label')

    def Load(self, node, *args, **kwargs):
        result = stock_load(self, node, *args, **kwargs)
        set_destination(self)
        return result

    def UpdateTime(self, *args, **kwargs):
        result = stock_time(self, *args, **kwargs)
        if not getattr(self, 'destroyed', False):
            set_destination(self)
        return result

    def FindMoonForProbe(self, probe, *args, **kwargs):
        # Our probes survey planets, fields and stars, so no moon is looked for along their course.
        if is_our_probe(getattr(probe, 'typeID', 0)):
            self.moonProbeTracker.RegisterMoonToProbe(probe.probeID, None)
            return None
        return stock_find(self, probe, *args, **kwargs)

    def GetNoProbesTooltipText(*args, **kwargs):
        text = stock_no_probes(*args, **kwargs)
        try:
            if text.endswith(NO_PROBES_MOON_ENDING):
                text = text[:-len(NO_PROBES_MOON_ENDING)] + NO_PROBES_ENDING
        except Exception:
            pass
        return text

    window_cls.UpdateInfo = UpdateInfo
    entry_cls.Load = Load
    entry_cls.UpdateTime = UpdateTime
    svc_cls.FindMoonForProbe = FindMoonForProbe
    scanner.GetNoProbesTooltipText = GetNoProbesTooltipText
    # A window already open picks the words up now.
    try:
        window = window_cls.GetIfOpen(windowID=window_cls.default_windowID)
        if window is not None:
            window.UpdateInfo()
    except Exception:
        log_once('probe refresh', 'probe window refresh')


# ------------------------------------------------------------------ the server's pushes

def on_survey(payload):
    """A survey finished: the surveyed objects turn green, and the log refreshes or its button blinks."""
    if int(payload.get('systemID') or 0) == system_id():
        set_surveyed(payload.get('systemID'), payload.get('surveyed') or [])
    newest = payload.get('newest') or ''
    if not newest or newest == STATE.get('seen'):
        return
    window = SurveyLogWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    if window is not None:
        window.FillList()
        window.ShowReport(newest)
    else:
        STATE['seen'] = newest
        STATE['blink'] = blink_button()


class ExplorationListener(object):
    __notifyevents__ = ['OnReverieExploration', 'OnSessionChanged']

    def OnReverieExploration(self, body, *args):
        try:
            if isinstance(body, str):
                body = body.decode('utf-8')
            on_survey(json.loads(body) if body else {})
        except Exception:
            log_once('push', 'OnReverieExploration')

    def OnSessionChanged(self, isRemote, sess, change):
        try:
            if 'solarsystemid2' in change or 'solarsystemid' in change or 'charid' in change:
                fetch_surveyed_soon()
        except Exception:
            log_once('session', 'OnSessionChanged')


def install_listener():
    old = STATE.get('listener')
    if old is not None:
        try:
            builtin('sm').UnregisterNotify(old)
        except Exception:
            pass
    listener = ExplorationListener()
    builtin('sm').RegisterNotify(listener)
    STATE['listener'] = listener


# ------------------------------------------------------------------ test hooks

def describe():
    """What the script sees, for the client agent."""
    window = SurveyLogWindow.GetIfOpen(windowID=WINDOW_ID) if UI_ERROR is None else None
    out = {
        'probeTypes': [PROBE_MIN, PROBE_MAX],
        'greenIcons': GREEN_ICONS,
        'installed': sorted(STATE.get('installed') or []),
        'surveyedSystem': STATE.get('surveyedSystem'),
        'surveyed': sorted(STATE.get('surveyed') or []),
        'seen': STATE.get('seen'),
        'blink': STATE.get('blink'),
        'uiError': UI_ERROR,
        'window': None,
    }
    if window is not None:
        report = getattr(window, 'report', None) or {}
        out['window'] = {
            'reportID': window.reportID,
            'rows': [{'id': row.get('id'), 'time': row.get('time'), 'title': row.get('title'), 'system': row.get('system')} for row in window.rows],
            'title': window.titleLabel.text,
            'meta': window.metaLabel.text,
            'status': window.statusLabel.text,
            'body': window.bodyLabel.text,
            'rewards': report.get('rewards') if report.get('id') == window.reportID else [],
        }
    return out


def press(control, **kw):
    """Does what a click would: open, close, refresh, report (id=...), surveyed, overview."""
    if control == 'open':
        open_log(kw.get('id'))
    elif control == 'close':
        close_log()
    elif control == 'refresh':
        window = SurveyLogWindow.GetIfOpen(windowID=WINDOW_ID)
        if window is not None:
            window.OnRefresh()
    elif control == 'report':
        open_log(kw.get('id'))
    elif control == 'surveyed':
        fetch_surveyed()
    elif control == 'overview':
        return reload_overviews()
    else:
        raise ValueError('unknown control %r' % (control,))
    return describe()


STATE['hooks'] = {'describe': describe, 'press': press, 'open': open_log, 'destination': probe_destination}


# ------------------------------------------------------------------ install

def install():
    """Installs each part once the client can take it (login scripts run before character selection)."""
    if PROBE_MAX < PROBE_MIN:
        log('idle: no probe types sent')
        return
    generation = STATE.get('generation', 0) + 1
    STATE['generation'] = generation
    STATE['installed'] = set()
    try:
        if UI_ERROR is None:
            Window.CloseIfOpen(windowID=WINDOW_ID)
    except Exception:
        pass

    def attempt():
        import blue
        done = STATE['installed']
        steps = [('listener', install_listener, lambda sm: True)]
        if UI_ERROR is None:
            steps.append(('neocom', install_neocom_button, lambda sm: sm.IsServiceRunning('neocom')))
            steps.append(('probe window', install_probe_window, lambda sm: True))
        if GREEN_ICONS:
            steps.append(('green icons', install_green_icons, lambda sm: True))
        for tries in range(120):
            if STATE.get('generation') != generation:
                return
            sm = builtin('sm')
            for name, step, ready in steps:
                if name in done or sm is None:
                    continue
                try:
                    if not ready(sm):
                        continue
                    step()
                    done.add(name)
                except Exception:
                    if tries in (0, 119):
                        log_once('%s %d' % (name, tries), '%s (try %d)' % (name, tries + 1))
            if len(done) == len(steps):
                log('installed: %s' % ', '.join(sorted(done)))
                break
            blue.pyos.synchro.SleepWallclock(2000)
        if system_id():
            fetch_surveyed()

    import uthread
    uthread.new(attempt)


try:
    install()
except Exception:
    log_once('install', 'install')
