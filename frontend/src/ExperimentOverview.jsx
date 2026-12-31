import { createChartHistoryQueue } from "./utils/chartHistoryQueue";
import useDocumentTitle from "./hooks/useDocumentTitle";
import { useState, useEffect, useMemo, Fragment } from 'react';

import Grid from "@mui/material/Grid";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import EmptyState from "./components/EmptyState";
import LogTable from "./components/LogTable";
import ExperimentSummary from "./components/ExperimentSummary";
import Chart from "./components/Chart";
import ChartPreferencesControl from "./components/ChartPreferencesControl";
import MediaCard from "./components/MediaCard";
import {RunningProfilesContainer} from "./Profiles";
import { RunningProfilesProvider} from './providers/RunningProfilesContext';
import { getConfig, getRelabelMap } from "./utils/config";
import { createUnitColorMap } from "./utils/color";
import { byUnit, sortNatural } from "./utils/naturalSort";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import OpenWithIcon from "@mui/icons-material/OpenWith";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import { useMQTT } from './providers/MQTTContext';
import { useExperiment } from './providers/ExperimentContext';
import ChartControlsRow from "./components/ChartControlsRow";
import useExperimentChartPreferences from "./hooks/useExperimentChartPreferences";
import useChartLayout, { LEFT, RIGHT } from "./hooks/useChartLayout";
import { experimentPathSegment } from "./utils/url";

function evaluateChartLookback(timeWindow, lookbackExpression) {
  if (timeWindow >= 0) {
    return timeWindow;
  }
  if (!lookbackExpression) {
    return 10000;
  }
  // Chart descriptors provide legacy JavaScript expressions for lookback values.
  return eval(lookbackExpression);
}

function evaluateChartTransformation(transformation) {
  // Chart descriptors provide legacy JavaScript functions for y-axis transformations.
  return eval(transformation || "(y) => y");
}


function ChartDropMarker() {
  return (
    <Grid size={12} data-testid="chart-drop-marker">
      <Box sx={{ height: 4, borderRadius: 1, backgroundColor: "primary.main" }} />
    </Grid>
  );
}


function Charts(props) {
  const { layout, column, scheduleHistory } = props;
  const config = props.config
  const { client, subscribeToTopic, unsubscribeFromTopic } = useMQTT();
  const experiment = props.experimentMetadata.experiment;
  const descriptorsByKey = new Map(
    props.chartPreferences.descriptors.map((descriptor) => [descriptor.chart_key, descriptor]),
  );
  const charts = layout.columns[column]
    .map((chartKey) => descriptorsByKey.get(chartKey))
    .filter(Boolean);

  const { drag } = layout;
  // The marker's index skips the chart being dragged, which stays in place until it's dropped.
  const markerIndex = drag?.column === column ? drag.index : null;
  const restingKeys = charts.map((chart) => chart.chart_key).filter((key) => key !== drag?.chartKey);

  return (
    <Fragment>
      {charts.map((chart) => {
        const chart_key = chart.chart_key;
        return (
          <Fragment key={`grid-chart-${chart_key}`}>
            {markerIndex !== null && restingKeys[markerIndex] === chart_key && <ChartDropMarker />}
            <Grid size={12} data-chart-key={chart_key}>
              <Card sx={{ maxHeight: "100%", position: "relative", opacity: drag?.chartKey === chart_key ? 0.5 : 1 }}>
                <Tooltip title={drag ? "" : "Drag to move, or use the arrow keys"}>
                  <IconButton
                    size="small"
                    aria-label={`Move ${chart.title}`}
                    sx={{
                      position: "absolute",
                      top: 4,
                      right: 4,
                      zIndex: 1,
                      cursor: drag ? "grabbing" : "grab",
                      touchAction: "none", // let a finger drag the chart instead of scrolling
                    }}
                    {...layout.getHandleProps(chart_key)}
                  >
                    <OpenWithIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Chart
                  // Charts keep the colors they resolve when history loads, so new choices remount them.
                  key={`chart-${chart_key}-${experiment}-all-${props.timeWindow}-${props.timeScale}-${props.unitColorsKey}`}
                  scheduleHistory={scheduleHistory}
                  chartKey={chart_key}
                  config={config}
                  dataSource={chart.data_source}
                  title={chart.title}
                  topic={chart.mqtt_topic}
                  payloadKey={chart.payload_key}
                  yAxisLabel={chart.y_axis_label}
                  experiment={experiment}
                  experimentStartTime={props.experimentMetadata.started_at}
                  downSample={chart.down_sample}
                  interpolation={chart.interpolation || "stepAfter"}
                  yAxisDomain={chart.y_axis_domain ? chart.y_axis_domain : null}
                  lookback={evaluateChartLookback(props.timeWindow, chart.lookback)}
                  fixedDecimals={chart.fixed_decimals}
                  relabelMap={props.relabelMap}
                  yTransformation={evaluateChartTransformation(chart.y_transformation)}
                  dataSourceColumn={chart.data_source_column}
                  isPartitionedBySensor={["raw_optical_density", 'optical_density'].includes(chart_key)}
                  isLiveChart={true}
                  byDuration={props.timeScale === "hours"}
                  client={client}
                  subscribeToTopic={subscribeToTopic}
                  unsubscribeFromTopic={unsubscribeFromTopic}
                  unitsColorMap={props.unitsColorMap}
                />
              </Card>
            </Grid>
          </Fragment>
        );
      })}
      {markerIndex !== null && markerIndex >= restingKeys.length && <ChartDropMarker />}
    </Fragment>
  );}


// Stands in for the charts when there are none to show, and is null otherwise.
function ChartsStatus({ chartPreferences }) {
  if (chartPreferences.isLoading) {
    return <CircularProgress aria-label="Loading charts" size={24} />;
  }

  if (chartPreferences.error) {
    return (
      <Alert
        severity="error"
        action={<Button onClick={() => chartPreferences.refresh()}>Retry</Button>}
      >
        {chartPreferences.error}
      </Alert>
    );
  }

  if (chartPreferences.selectedChartKeys.length === 0) {
    return (
      <EmptyState>
        No charts are selected for this page. Use the settings to add one.
      </EmptyState>
    );
  }

  return null;
}


function Overview(props) {

  const {experimentMetadata, updateExperiment} = useExperiment()
  const [config, setConfig] = useState({})
  const [configReady, setConfigReady] = useState(false)
  const [relabelMap, setRelabelMap] = useState({})

  const initialTimeScale = localStorage.getItem('timeScale') || config['ui.overview.settings']?.['time_display_mode'] || 'hours';
  const initialTimeWindow = parseInt(localStorage.getItem('timeWindow')) >= 0 ? parseInt(localStorage.getItem('timeWindow')) :  1000000;
  const [timeScale, setTimeScale] = useState(initialTimeScale);
  const [timeWindow, setTimeWindow] = useState(initialTimeWindow);
  const [units, setUnits] = useState([])
  // Every Pioreactor ever assigned to the experiment; their lines stay in the charts after unassignment.
  const [historicalUnitNames, setHistoricalUnitNames] = useState([])
  const [hasFetchedUnits, setHasFetchedUnits] = useState(false)
  // Set even when the workers request fails, so charts still render.
  const [unitsSettledFor, setUnitsSettledFor] = useState(null)
  const theme = useTheme();
  const isTwoColumn = useMediaQuery(theme.breakpoints.up("lg"), { noSsr: true })
  const cardsConfig = config['ui.overview.cards'] || {};
  const chartPreferences = useExperimentChartPreferences({
    chartPage: "overview",
    config,
    configReady,
    experiment: experimentMetadata.experiment,
  });
  const chartLayout = useChartLayout({
    chartKeys: chartPreferences.selectedChartKeys,
    experiment: experimentMetadata.experiment,
    isTwoColumn,
    save: chartPreferences.save,
  });
  const scheduleHistory = useMemo(createChartHistoryQueue, []);
  const unitNames = useMemo(() => units.map((unit) => unit.pioreactor_unit), [units])
  // Current units first, so unassigned ones don't shift their colors.
  const colorUnitNames = useMemo(
    () => [...unitNames, ...sortNatural(historicalUnitNames.filter((unit) => !unitNames.includes(unit)))],
    [unitNames, historicalUnitNames],
  )
  const colorChoiceUnitNames = useMemo(() => sortNatural(colorUnitNames), [colorUnitNames])
  // Seed colors in the server's sorted worker order so they don't depend on which chart's history loads first.
  const unitsColorMap = useMemo(
    () => createUnitColorMap(colorUnitNames, chartPreferences.unitColors),
    [colorUnitNames, chartPreferences.unitColors],
  )
  const unitColorsKey = JSON.stringify(chartPreferences.unitColors)


  useDocumentTitle(props.title);

  useEffect(() => {
    getConfig(setConfig).finally(() => setConfigReady(true))
  }, []);

  useEffect(() => {
    if (!experimentMetadata.experiment) {
      return;
    }

    getRelabelMap(setRelabelMap, experimentMetadata.experiment)
  }, [experimentMetadata.experiment])

  useEffect(() => {
    async function fetchWorkers(experiment) {
      const historyRequest = Promise.resolve()
        .then(() => fetch(`/api/experiments/${experimentPathSegment(experiment)}/historical_worker_assignments`))
        .then((response) => (response.ok ? response.json() : []))
        .catch(() => []);
      try {
        const response = await fetch(`/api/experiments/${experimentPathSegment(experiment)}/workers`);
        if (response.ok) {
          const units = await response.json();
          setUnits(sortNatural(units, byUnit));
          setHasFetchedUnits(true);
        } else {
          console.error('Failed to fetch workers:', response.statusText);
        }
      } catch (error) {
        console.error('Error fetching workers:', error);
      } finally {
        const assignments = await historyRequest;
        setHistoricalUnitNames(assignments.map(byUnit));
        setUnitsSettledFor(experiment);
      }
    };


    if (experimentMetadata.experiment){
        setHasFetchedUnits(false)
        setUnits([])
        setHistoricalUnitNames([])
        fetchWorkers(experimentMetadata.experiment)
    }
  }, [experimentMetadata.experiment])

  const showAssignmentAlert = hasFetchedUnits && unitNames.length === 0

  const chartControls = (
    <ChartControlsRow
      timeWindow={timeWindow}
      setTimeWindow={setTimeWindow}
      timeScale={timeScale}
      setTimeScale={setTimeScale}
      settingsControl={
        <ChartPreferencesControl
          chartPageLabel="Overview"
          chartPreferences={chartPreferences}
          experiment={experimentMetadata.experiment}
          relabelMap={relabelMap}
          units={colorChoiceUnitNames}
        />
      }
    />
  )

  // Charts keep the colors they resolve when history loads, so wait for the seeded map.
  const areUnitsSettled = unitsSettledFor === experimentMetadata.experiment
  const areChartsReady = areUnitsSettled && !chartPreferences.isLoading && !chartPreferences.error

  const renderCharts = (column) => (
    <Charts
      layout={chartLayout}
      column={column}
      scheduleHistory={scheduleHistory}
      chartPreferences={chartPreferences}
      unitsColorMap={unitsColorMap}
      unitColorsKey={unitColorsKey}
      config={config}
      timeScale={timeScale}
      timeWindow={timeWindow}
      experimentMetadata={experimentMetadata}
      relabelMap={relabelMap}
    />
  )

  return (
    <Fragment>
      <Grid container spacing={2} sx={{ justifyContent: "space-between", userSelect: chartLayout.drag ? "none" : "auto" }}>
        <Grid
          size={{
            xs: 12,
            md: 12
          }}>
          <ExperimentSummary experimentMetadata={experimentMetadata} updateExperiment={updateExperiment} showAssignmentAlert={showAssignmentAlert}/>
        </Grid>


        {!isTwoColumn && <Grid size={12}>{chartControls}</Grid>}

        <Grid
          ref={chartLayout.leftRef}
          container
          spacing={2}
          sx={{height: "100%",  justifyContent: "flex-start" }}
          size={{
            xs: 12,
            lg: 7
          }}>
          {chartLayout.error && (
            <Grid size={12}>
              <Alert severity="error">{chartLayout.error}</Alert>
            </Grid>
          )}
          {areUnitsSettled
            ? <ChartsStatus chartPreferences={chartPreferences} />
            : <CircularProgress aria-label="Loading charts" size={24} />}
          {areChartsReady && renderCharts(LEFT)}
        </Grid>

        <Grid
          ref={chartLayout.rightRef}
          container
          spacing={1}
          sx={{height: "100%",  justifyContent: "flex-end" }}
          size={{
            xs: 12,
            lg: 5
          }}>

          {isTwoColumn && <Grid size={12}>{chartControls}</Grid>}
          {isTwoColumn && areChartsReady && renderCharts(RIGHT)}

          {( cardsConfig['dosings'] === "1") &&
            <Grid size={12}>
              <MediaCard key={experimentMetadata.experiment} experiment={experimentMetadata.experiment} startedAt={experimentMetadata.started_at} relabelMap={relabelMap}/>
            </Grid>
          }

        {( cardsConfig['profiles'] === "1") &&
        <Grid size={12}>
          <RunningProfilesProvider experiment={experimentMetadata.experiment}>
            <RunningProfilesContainer/>
          </RunningProfilesProvider>
        </Grid>
       }

        {( cardsConfig['event_logs'] === "1") &&
          <Grid size={12}>
            <LogTable units={unitNames} byDuration={timeScale==="hours"} experimentStartTime={experimentMetadata.started_at} experiment={experimentMetadata.experiment} config={config} relabelMap={relabelMap}/>
          </Grid>
        }
        </Grid>

      </Grid>
    </Fragment>
  );
}
export default Overview;
