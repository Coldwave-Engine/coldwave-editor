"""Failure paths of the car recorder; no engine, GPU, socket or build is launched."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import record_car_r258 as recorder


class CarRecording(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(recorder.OLD.read_text())
        # Validation input only: never published as a recording.
        self.data["engine"] = recorder.VERSION
        self.eyes = [view["asked"] for view in [self.data["eye20"], *self.data["more20"]]]

    def test_complete_old_shape_and_all_pngs_are_validated(self):
        recorder.validate(self.data, self.eyes)

    def test_derived_orbit_uses_the_hosts_decimal_reading(self):
        # The editor's orbited() on the old step20 answers gives this decimal;
        # real_car's serde_json parser wrote the adjacent f64 into the old eye20.
        decimal = "-0.12459938368270645"
        recorded = self.data["eye20"]["asked"]["turn"][0]
        self.assertNotEqual(float(decimal), recorded)
        self.assertEqual(recorder.host_float(decimal), recorded)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "eyes.json"
            derived = copy.deepcopy(self.eyes)
            derived[0]["turn"][0] = float(decimal)
            path.write_text(json.dumps(derived))
            recorder.validate(self.data, recorder.read_eyes(path))

    def test_difference_names_the_eye_field_and_both_complete_eyes(self):
        for field, damage in (
            ("turn[0]", lambda eye: eye["turn"].__setitem__(0, -0.12459938368270645)),
            ("width", lambda eye: eye.__setitem__("width", 853)),
            ("ortho", lambda eye: eye.__setitem__("ortho", 0)),
        ):
            with self.subTest(field=field):
                data = copy.deepcopy(self.data)
                damage(data["eye20"]["asked"])
                with self.assertRaises(ValueError) as error:
                    recorder.validate(data, self.eyes)
                message = str(error.exception)
                self.assertIn(f"eyes[0].{field}", message)
                self.assertIn(f"recorded={json.dumps(data['eye20']['asked'], sort_keys=True)}", message)
                self.assertIn(f"derived={json.dumps(self.eyes[0], sort_keys=True)}", message)

    def test_swapped_eyes_are_still_refused(self):
        data = copy.deepcopy(self.data)
        data["more20"][0], data["more20"][1] = data["more20"][1], data["more20"][0]
        with self.assertRaisesRegex(ValueError, r"eyes\[1\]\.at\[1\]"):
            recorder.validate(data, self.eyes)

    def test_host_float_fails_closed_outside_its_supported_decimal_range(self):
        for decimal in ("1e-309", "1e309", "18446744073709551616.0", "1.7976931348623159e308"):
            with self.subTest(decimal=decimal), self.assertRaises(ValueError):
                recorder.host_float(decimal)

    def test_missing_view_blame_and_broken_png_are_rejected(self):
        for damage in ("view", "blame", "png", "eye", "matrix", "version"):
            with self.subTest(damage=damage):
                data = copy.deepcopy(self.data)
                if damage == "view":
                    data["more20"].pop()
                elif damage == "blame":
                    del data["why20"]["value"]
                elif damage == "png":
                    data["step120"]["frame"]["png"] = data["step120"]["frame"]["png"][:-40]
                elif damage == "eye":
                    data["eye20"]["asked"]["fov"] += 1
                elif damage == "matrix":
                    data["more20"][0]["frame"]["viewProjection"] = []
                else:
                    data["engine"] = "wrong release"
                with self.assertRaises((ValueError, KeyError)):
                    recorder.validate(data, self.eyes)

    def test_failure_in_either_pass_or_derivation_preserves_destination(self):
        for fail_at in (1, 2, 3, 4, 5):
            with self.subTest(fail_at=fail_at), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                tool = root / "frost"
                tool.touch()
                output = root / "car.json"
                output.write_text("previous complete recording")
                calls = 0

                def run(_command, env):
                    nonlocal calls
                    calls += 1
                    if calls == fail_at:
                        raise subprocess.CalledProcessError(1, "recording pass")
                    if "CAR_RECORDING_EYES" in env:
                        Path(env["CAR_RECORDING_EYES"]).write_text(json.dumps(self.eyes))
                    else:
                        data = copy.deepcopy(self.data)
                        if fail_at == 4 and calls == 3:
                            data["more20"].pop()
                        if fail_at == 5 and calls == 3:
                            data["eye20"]["asked"]["turn"][0] = -0.12459938368270645
                        Path(env["RECORD_CAR"]).write_text(json.dumps(data))

                with patch.object(recorder.subprocess, "check_output", return_value=recorder.VERSION), patch.object(recorder, "run", side_effect=run):
                    with self.assertRaises((ValueError, subprocess.CalledProcessError)):
                        recorder.record(tool, output)
                self.assertEqual(output.read_text(), "previous complete recording")
                self.assertEqual(sorted(p.name for p in root.iterdir()), ["car.json", "frost"])

    def test_success_publishes_the_second_pass_bytes_only(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            tool = root / "frost"
            tool.touch()
            output = root / "car.json"
            output.write_text("previous recording")
            complete = json.dumps(self.data, indent=2) + "\n"
            def run(_command, env):
                if "CAR_RECORDING_EYES" in env:
                    Path(env["CAR_RECORDING_EYES"]).write_text(json.dumps(self.eyes))
                else:
                    Path(env["RECORD_CAR"]).write_text(complete)
            with patch.object(recorder.subprocess, "check_output", return_value=recorder.VERSION), patch.object(recorder, "run", side_effect=run):
                recorder.record(tool, output)
            self.assertEqual(output.read_text(), complete)
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["car.json", "frost"])


if __name__ == "__main__":
    unittest.main()
