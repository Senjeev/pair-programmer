import React from "react";
import { render, screen } from "@testing-library/react";
import { PeopleList } from "./PeoplePanel";
import { Person } from "./people";

const person = (name: string, here: boolean, me = false): Person => ({ name, here, me, typing: false, colour: 1 });

test("counts who is here, and shows who left without a seat", () => {
  render(<PeopleList people={[person("Maya", true, true), person("Lena", false)]} seats={3} lines={{}} onInvite={jest.fn()} onSeats={jest.fn()} />);
  expect(screen.getByText("1 of 3 seats taken")).toBeInTheDocument();
  expect(screen.getByText("2 open seats")).toBeInTheDocument();
  expect(screen.getByText("left")).toBeInTheDocument();
});
