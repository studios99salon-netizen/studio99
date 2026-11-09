import unittest
from dataclasses import replace

from engine import FRAME_COUNT, MOVES, Rejected, Signals, movement_index


class MovementTests(unittest.TestCase):
    neutral = Signals(0, 0, 0, 0.1, 0.1, 0.05, 0.05)

    def test_requires_observed_movement_for_every_prompt(self):
        for move in MOVES:
            with self.subTest(move=move), self.assertRaises(Rejected):
                movement_index(move, [self.neutral] * FRAME_COUNT)

    def test_checks_direction_and_returns_to_neutral(self):
        movements = {
            "look-left": {"gaze_left": 0.65},
            "look-right": {"gaze_right": 0.65},
            "turn-left": {"yaw": 24},
            "turn-right": {"yaw": -24},
            "tilt-left": {"roll": -22},
            "tilt-right": {"roll": 22},
        }
        for move, values in movements.items():
            with self.subTest(move=move):
                frames = [self.neutral] * FRAME_COUNT
                active = replace(self.neutral, **values)
                frames[10:13] = [active] * 3
                self.assertEqual(movement_index(move, frames), 11)
                opposite = move.rsplit("-", 1)[0] + ("-right" if move.endswith("-left") else "-left")
                with self.assertRaises(Rejected):
                    movement_index(opposite, frames)
                frames[-1] = active
                with self.assertRaises(Rejected):
                    movement_index(move, frames)

    def test_blinks_must_reopen_and_repeat(self):
        frames = [self.neutral] * FRAME_COUNT
        closed = replace(self.neutral, blink_left=0.75, blink_right=0.75)
        frames[9:11] = [closed, closed]
        with self.assertRaises(Rejected):
            movement_index("blink", frames)
        frames[16] = closed
        self.assertEqual(movement_index("blink", frames), 10)
